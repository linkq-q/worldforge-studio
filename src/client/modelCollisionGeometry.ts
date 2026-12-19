import * as THREE from 'three';
import type { Vec3 } from '../shared/protocol';
import { safeModelScale } from './modelRenderer';

interface ModelNode {
  id?: string;
  parent?: string;
  transform?: {
    pos?: Vec3;
    quat?: [number, number, number, number];
    scale?: Vec3;
  };
  mesh?: {
    type?: string;
    params?: Record<string, unknown>;
  };
}

interface ModelJson {
  nodes?: ModelNode[];
}

const MODEL_GEOMETRY_CACHE = new WeakMap<object, THREE.BufferGeometry>();

export function getModelCollisionGeometry(modelJson: unknown): THREE.BufferGeometry {
  if (typeof modelJson === 'object' && modelJson !== null) {
    const cached = MODEL_GEOMETRY_CACHE.get(modelJson);
    if (cached) return cached;
    const geometry = buildModelCollisionGeometry(modelJson);
    MODEL_GEOMETRY_CACHE.set(modelJson, geometry);
    return geometry;
  }
  return buildModelCollisionGeometry(modelJson);
}

export function buildModelCollisionGeometry(modelJson: unknown): THREE.BufferGeometry {
  const data = modelJson as ModelJson;
  const nodes = Array.isArray(data?.nodes) ? data.nodes : [];
  const byId = new Map(nodes
    .filter((node): node is ModelNode & { id: string } => typeof node.id === 'string' && node.id.length > 0)
    .map((node) => [node.id, node]));
  const matrices = new Map<ModelNode, THREE.Matrix4>();
  const visiting = new Set<ModelNode>();
  const vertices: number[] = [];

  const worldMatrix = (node: ModelNode): THREE.Matrix4 => {
    const cached = matrices.get(node);
    if (cached) return cached;
    if (visiting.has(node)) return localNodeMatrix(node);
    visiting.add(node);
    const local = localNodeMatrix(node);
    const parent = typeof node.parent === 'string' ? byId.get(node.parent) : undefined;
    const result = parent ? worldMatrix(parent).clone().multiply(local) : local;
    visiting.delete(node);
    matrices.set(node, result);
    return result;
  };

  for (const node of nodes) {
    if (!node.mesh) continue;
    const primitive = buildModelPrimitiveGeometry(node.mesh.type ?? 'box', node.mesh.params ?? {});
    appendGeometryTriangles(vertices, primitive, worldMatrix(node));
    primitive.dispose();
  }

  if (vertices.length === 0) {
    const fallback = new THREE.BoxGeometry(1.2, 1.2, 1.2);
    appendGeometryTriangles(vertices, fallback, new THREE.Matrix4().makeTranslation(0, 0.6, 0));
    fallback.dispose();
  }

  const geometry = geometryFromVertices(vertices);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  if (bounds && !bounds.isEmpty()) {
    geometry.translate(
      -(bounds.min.x + bounds.max.x) / 2,
      -bounds.min.y,
      -(bounds.min.z + bounds.max.z) / 2
    );
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

function localNodeMatrix(node: ModelNode): THREE.Matrix4 {
  const transform = node.transform ?? {};
  const position = validVector(transform.pos, [0, 0, 0]);
  const quaternion = validQuaternion(transform.quat);
  const scale = safeModelScale(validPositiveArrayVector(transform.scale, [1, 1, 1]));
  return new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(...scale));
}

export function appendGeometryTriangles(target: number[], geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): void {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = source.getAttribute('position');
  const point = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index).applyMatrix4(matrix);
    target.push(point.x, point.y, point.z);
  }
  if (source !== geometry) source.dispose();
}

export function geometryFromVertices(vertices: number[]): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

function buildModelPrimitiveGeometry(type: string, params: Record<string, unknown>): THREE.BufferGeometry {
  const num = (key: string, fallback: number) => finiteNumber(params[key], fallback);
  switch (type) {
    case 'box':
      return new THREE.BoxGeometry(num('width', 1) || 1, num('height', 1) || 1, num('depth', 1) || 1);
    case 'sphere':
      return new THREE.SphereGeometry(num('radius', 1) || 1, integerParam(params.widthSegments, 8, 3), integerParam(params.heightSegments, 6, 2));
    case 'cylinder':
      return new THREE.CylinderGeometry(
        finiteNumber(params.radiusTop, 1),
        finiteNumber(params.radiusBottom, 1),
        num('height', 1) || 1,
        integerParam(params.radialSegments, 8, 3)
      );
    case 'cone':
      return new THREE.ConeGeometry(num('radius', 1) || 1, num('height', 1) || 1, integerParam(params.radialSegments, 8, 3));
    case 'torus': {
      const geometry = new THREE.TorusGeometry(
        num('radius', 1) || 1,
        num('tube', 0.3) || 0.3,
        integerParam(params.radialSegments, 8, 3),
        integerParam(params.tubularSegments, 12, 3)
      );
      geometry.rotateX(-Math.PI / 2);
      return geometry;
    }
    case 'icosahedron':
      return new THREE.IcosahedronGeometry(num('radius', 1) || 1, integerParam(params.detail, 0, 0));
    case 'dodecahedron':
      return new THREE.DodecahedronGeometry(num('radius', 1) || 1, integerParam(params.detail, 0, 0));
    case 'octahedron':
      return new THREE.OctahedronGeometry(num('radius', 1) || 1, integerParam(params.detail, 0, 0));
    case 'wedge': {
      const width = num('width', 1) || 1;
      const height = num('height', 1) || 1;
      const depth = num('depth', 1) || 1;
      const shape = new THREE.Shape();
      shape.moveTo(-width / 2, -height / 2);
      shape.lineTo(width / 2, -height / 2);
      shape.lineTo(-width / 2, height / 2);
      shape.closePath();
      const geometry = new THREE.ExtrudeGeometry(shape, { steps: 1, depth, bevelEnabled: false });
      geometry.translate(0, 0, -depth / 2);
      geometry.computeVertexNormals();
      return geometry;
    }
    case 'tri':
      return buildTriangleGeometry(params);
    case 'patch':
      return buildPatchGeometry(params);
    default:
      return new THREE.BoxGeometry(1, 1, 1);
  }
}

function buildTriangleGeometry(params: Record<string, unknown>): THREE.BufferGeometry {
  const a = validArrayVector(params.a, [0, 0, 0]);
  const b = validArrayVector(params.b, [1, 0, 0]);
  const c = validArrayVector(params.c, [0, 1, 0]);
  const thickness = Math.max(0, finiteNumber(params.d, 0));
  if (thickness <= 0) return geometryFromVertices([...a, ...b, ...c]);

  const va = new THREE.Vector3(...a);
  const vb = new THREE.Vector3(...b);
  const vc = new THREE.Vector3(...c);
  const normal = new THREE.Vector3().crossVectors(vb.clone().sub(va), vc.clone().sub(va)).normalize();
  const offset = normal.multiplyScalar(thickness / 2);
  const fa = va.clone().add(offset);
  const fb = vb.clone().add(offset);
  const fc = vc.clone().add(offset);
  const ba = va.clone().sub(offset);
  const bb = vb.clone().sub(offset);
  const bc = vc.clone().sub(offset);
  return geometryFromVertices([
    fa, fb, fc, ba, bc, bb,
    fa, ba, fb, fb, ba, bb,
    fb, bb, fc, fc, bb, bc,
    fc, bc, fa, fa, bc, ba
  ].flatMap((point) => [point.x, point.y, point.z]));
}

function buildPatchGeometry(params: Record<string, unknown>): THREE.BufferGeometry {
  const vertices = Array.isArray(params.vertices)
    ? params.vertices.map((value) => finiteNumber(value, 0))
    : [];
  const vertexCount = Math.floor(vertices.length / 3);
  if (vertexCount < 3) return new THREE.BoxGeometry(1, 1, 1);
  const thickness = Math.max(0, finiteNumber(params.d, 0));
  if (thickness <= 0) return geometryFromVertices(vertices);

  const v0 = new THREE.Vector3(vertices[0], vertices[1], vertices[2]);
  const v1 = new THREE.Vector3(vertices[3], vertices[4], vertices[5]);
  const v2 = new THREE.Vector3(vertices[6], vertices[7], vertices[8]);
  const normal = new THREE.Vector3().crossVectors(v1.clone().sub(v0), v2.clone().sub(v0));
  if (normal.lengthSq() < 1e-10) normal.set(0, 1, 0);
  else normal.normalize();
  const offset = normal.multiplyScalar(thickness / 2);
  const front: number[] = [];
  const back: number[] = [];
  for (let index = 0; index < vertexCount; index += 1) {
    const point = new THREE.Vector3(vertices[index * 3], vertices[index * 3 + 1], vertices[index * 3 + 2]);
    const frontPoint = point.clone().add(offset);
    const backPoint = point.clone().sub(offset);
    front.push(frontPoint.x, frontPoint.y, frontPoint.z);
    back.push(backPoint.x, backPoint.y, backPoint.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([...front, ...back], 3));
  const indices: number[] = [];
  for (let index = 1; index < vertexCount - 1; index += 1) indices.push(0, index, index + 1);
  for (let index = 1; index < vertexCount - 1; index += 1) indices.push(vertexCount, vertexCount + index + 1, vertexCount + index);
  for (let index = 0; index < vertexCount; index += 1) {
    const next = (index + 1) % vertexCount;
    indices.push(index, next, vertexCount + next, index, vertexCount + next, vertexCount + index);
  }
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

function integerParam(value: unknown, fallback: number, minimum: number): number {
  return Math.max(minimum, Math.round(finiteNumber(value, fallback)));
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function validArrayVector(value: unknown, fallback: Vec3): Vec3 {
  if (!Array.isArray(value) || value.length < 3) return [...fallback];
  return [finiteNumber(value[0], fallback[0]), finiteNumber(value[1], fallback[1]), finiteNumber(value[2], fallback[2])];
}

function validPositiveArrayVector(value: unknown, fallback: Vec3): Vec3 {
  const vector = validArrayVector(value, fallback);
  return [
    vector[0] > 0 ? vector[0] : fallback[0],
    vector[1] > 0 ? vector[1] : fallback[1],
    vector[2] > 0 ? vector[2] : fallback[2]
  ];
}

function validVector(value: unknown, fallback: Vec3): THREE.Vector3 {
  return new THREE.Vector3(...validArrayVector(value, fallback));
}

function validQuaternion(value: unknown): THREE.Quaternion {
  if (!Array.isArray(value) || value.length < 4) return new THREE.Quaternion();
  const quaternion = new THREE.Quaternion(
    finiteNumber(value[0], 0),
    finiteNumber(value[1], 0),
    finiteNumber(value[2], 0),
    finiteNumber(value[3], 1)
  );
  return quaternion.lengthSq() > 1e-12 ? quaternion.normalize() : new THREE.Quaternion();
}
