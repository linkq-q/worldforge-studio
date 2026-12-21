import * as THREE from 'three';
import type { EditableMap } from '../shared/map';

const COPLANAR_NORMAL_DOT = 0.9999;
const COPLANAR_DISTANCE_EPSILON = 0.0001;
const COPLANAR_OVERLAP_EPSILON = 0.0001;

interface ModelNode {
  id: string;
  parent?: string;
  transform?: {
    pos?: [number, number, number];
    quat?: [number, number, number, number];
    scale?: [number, number, number];
  };
  mesh?: {
    type?: string;
    params?: Record<string, unknown>;
    material?: Record<string, unknown>;
  };
  [key: string]: unknown;
}

interface ModelJson {
  nodes?: ModelNode[];
  [key: string]: unknown;
}

interface PrimitiveBase {
  node: ModelNode;
  matrixWorld: THREE.Matrix4;
  volume: number;
}

interface BoxPrimitive extends PrimitiveBase {
  type: 'box';
  width: number;
  height: number;
  depth: number;
}

interface CylinderPrimitive extends PrimitiveBase {
  type: 'cylinder';
  radiusTop: number;
  radiusBottom: number;
  height: number;
}

interface ConePrimitive extends PrimitiveBase {
  type: 'cone';
  radius: number;
  height: number;
}

interface WedgePrimitive extends PrimitiveBase {
  type: 'wedge';
  width: number;
  height: number;
  depth: number;
}

type PrimitiveEntry = BoxPrimitive | CylinderPrimitive | ConePrimitive | WedgePrimitive;

interface RectFace {
  type: 'rect';
  normal: THREE.Vector3;
  center: THREE.Vector3;
  corners: THREE.Vector3[];
}

interface CircleFace {
  type: 'circle';
  normal: THREE.Vector3;
  center: THREE.Vector3;
  radius: number;
}

type PrimitiveFace = RectFace | CircleFace;

export interface ModelZFightingStats {
  entries: number;
  pairChecks: number;
  resolvedPairs: number;
  adjustedNodes: number;
  maxDepthLayer: number;
}

export interface ModelZFightingResult {
  modelJson: unknown;
  stats: ModelZFightingStats;
}

export interface MapZFightingResult {
  map: EditableMap;
  stats: ModelZFightingStats & { adjustedAssets: number };
}

/**
 * Separates shallowly embedded thin panels and assigns render-only depth layers
 * to overlapping coplanar primitives, including instanced/batched render paths.
 * The source model is never mutated; an unchanged model is returned by
 * reference when no overlapping coplanar faces are found.
 *
 * Only faces whose normals point the SAME direction can visibly z-fight:
 * opposite-facing contacts (decal bottom against base top) are backface-culled
 * or occluded. Same-color faces still need distinct depth layers because later
 * material tags and render effects can make them visually different.
 */
export function resolveModelZFighting(modelJson: unknown): ModelZFightingResult {
  const emptyStats = (): ModelZFightingStats => ({
    entries: 0,
    pairChecks: 0,
    resolvedPairs: 0,
    adjustedNodes: 0,
    maxDepthLayer: 0
  });
  if (!isRecord(modelJson)) return { modelJson, stats: emptyStats() };
  const data = modelJson as ModelJson;
  if (!Array.isArray(data.nodes)) return { modelJson, stats: emptyStats() };

  const nodes = data.nodes.filter(isModelNode);
  let entries = collectPrimitiveEntries(nodes);
  const panelPositions = shallowPanelPositions(entries);
  const renderNodes = panelPositions.size ? data.nodes.map(node => {
    const position = panelPositions.get(node);
    return position ? { ...node, transform: { ...node.transform, pos: position } } : node;
  }) : data.nodes;
  if (panelPositions.size) entries = collectPrimitiveEntries(renderNodes.filter(isModelNode));
  const stats: ModelZFightingStats = {
    entries: entries.length,
    pairChecks: 0,
    resolvedPairs: 0,
    adjustedNodes: 0,
    maxDepthLayer: 0
  };
  if (entries.length < 2) return { modelJson, stats };

  const conflicts = new Map<PrimitiveEntry, Set<PrimitiveEntry>>();
  for (let index = 0; index < entries.length; index += 1) {
    for (let otherIndex = index + 1; otherIndex < entries.length; otherIndex += 1) {
      const first = entries[index];
      const second = entries[otherIndex];
      stats.pairChecks += 1;
      if (!hasCoplanarOverlap(first, second)) continue;
      if (!conflicts.has(first)) conflicts.set(first, new Set());
      if (!conflicts.has(second)) conflicts.set(second, new Set());
      conflicts.get(first)!.add(second);
      conflicts.get(second)!.add(first);
      stats.resolvedPairs += 1;
    }
  }
  if (conflicts.size === 0 && panelPositions.size === 0) return { modelJson, stats };

  const ordered = [...entries].sort((first, second) => (
    second.volume - first.volume
    || (first.node.id < second.node.id ? -1 : first.node.id > second.node.id ? 1 : 0)
  ));
  const priority = new Map(ordered.map((entry, index) => [entry, index]));
  const depthLayers = new Map<ModelNode, number>();
  for (const entry of ordered) {
    let layer = 0;
    for (const conflict of conflicts.get(entry) ?? []) {
      if ((priority.get(conflict) ?? Number.MAX_SAFE_INTEGER) >= (priority.get(entry) ?? 0)) continue;
      layer = Math.max(layer, (depthLayers.get(conflict.node) ?? 0) + 1);
    }
    if (layer > 0) depthLayers.set(entry.node, layer);
  }

  const adjustedNodes = renderNodes.map((node) => {
    const layer = depthLayers.get(node);
    if (!layer || !node.mesh) return node;
    return {
      ...node,
      mesh: {
        ...node.mesh,
        material: {
          ...(node.mesh.material ?? {}),
          coplanarDepthLayer: layer,
          polygonOffset: true,
          polygonOffsetFactor: -layer,
          polygonOffsetUnits: -layer
        }
      }
    };
  });
  stats.adjustedNodes = new Set([
    ...[...depthLayers.keys()].map(node => node.id), ...[...panelPositions.keys()].map(node => node.id)
  ]).size;
  stats.maxDepthLayer = Math.max(0, ...depthLayers.values());
  return { modelJson: { ...data, nodes: adjustedNodes }, stats };
}

/** A thin inset plate can miss coplanar detection while still disappearing into its backing wall. */
function shallowPanelPositions(entries: PrimitiveEntry[]): Map<ModelNode, [number, number, number]> {
  const positions = new Map<ModelNode, [number, number, number]>();
  const boxes = entries.filter((entry): entry is BoxPrimitive => entry.type === 'box');
  const faces = new Map(boxes.map(entry => [entry, boxWorldFaces(entry) as RectFace[]]));
  for (const panel of boxes) {
    const panelFaces = faces.get(panel)!;
    const sizes = [0, 2, 4].map(index => panelFaces[index].center.distanceTo(panelFaces[index + 1].center));
    const axis = sizes.indexOf(Math.min(...sizes));
    const thickness = sizes[axis];
    if (thickness > Math.min(...sizes.filter((_, index) => index !== axis)) * 0.2) continue;
    let offset: THREE.Vector3 | undefined;
    let ambiguous = false;
    for (const panelFace of panelFaces.slice(axis * 2, axis * 2 + 2)) {
      for (const host of boxes) {
        if (host === panel) continue;
        const hostFaces = faces.get(host)!;
        for (let index = 0; index < hostFaces.length; index += 1) {
          const hostFace = hostFaces[index];
          if (panelFace.normal.dot(hostFace.normal) < COPLANAR_NORMAL_DOT) continue;
          const hostThickness = hostFace.center.distanceTo(hostFaces[index ^ 1].center);
          if (hostThickness < thickness * 3) continue;
          const embedded = hostFace.normal.dot(hostFace.center.clone().sub(panelFace.center));
          // Only tiny, fully contained recesses; structural blocks and intentionally deep insets stay intact.
          if (embedded <= COPLANAR_DISTANCE_EPSILON || embedded > Math.min(0.02, thickness * 0.1)) continue;
          if (!rectContainsFace(hostFace, panelFace)) continue;
          // Keep the corrected faces within coplanar tolerance so the ordinary
          // depth-layer pass also stabilizes them at distant camera positions.
          const nextOffset = hostFace.normal.clone().multiplyScalar(embedded + COPLANAR_DISTANCE_EPSILON * 0.5);
          if (offset && offset.clone().normalize().dot(hostFace.normal) < COPLANAR_NORMAL_DOT) ambiguous = true;
          if (!offset || nextOffset.lengthSq() > offset.lengthSq()) offset = nextOffset;
        }
      }
    }
    if (!offset || ambiguous) continue;
    const parentInverse = localMatrixFor(panel.node).multiply(panel.matrixWorld.clone().invert());
    const position = new THREE.Vector3().setFromMatrixPosition(panel.matrixWorld).add(offset).applyMatrix4(parentInverse);
    positions.set(panel.node, position.toArray());
  }
  return positions;
}

function rectContainsFace(host: RectFace, panel: RectFace): boolean {
  const origin = host.corners[0];
  const u = host.corners[1].clone().sub(origin);
  const v = host.corners[2].clone().sub(origin);
  const uu = u.dot(u), vv = v.dot(v), uv = u.dot(v);
  const determinant = uu * vv - uv * uv;
  if (determinant <= 1e-12) return false;
  return panel.corners.every(corner => {
    const point = corner.clone().sub(origin);
    const pu = point.dot(u), pv = point.dot(v);
    const a = (pu * vv - pv * uv) / determinant;
    const b = (pv * uu - pu * uv) / determinant;
    return a >= 0 && a <= 1 && b >= 0 && b <= 1;
  });
}

/** Applies the model pass only to a render copy, leaving map/collider truth untouched. */
export function resolveMapModelZFighting(map: EditableMap): MapZFightingResult {
  let entries = 0;
  let pairChecks = 0;
  let resolvedPairs = 0;
  let adjustedNodes = 0;
  let maxDepthLayer = 0;
  let adjustedAssets = 0;
  let changed = false;
  const assets = map.assets?.map((asset) => {
    const result = resolveModelZFighting(asset.modelJson);
    entries += result.stats.entries;
    pairChecks += result.stats.pairChecks;
    resolvedPairs += result.stats.resolvedPairs;
    adjustedNodes += result.stats.adjustedNodes;
    maxDepthLayer = Math.max(maxDepthLayer, result.stats.maxDepthLayer);
    if (result.modelJson === asset.modelJson) return asset;
    changed = true;
    adjustedAssets += 1;
    return { ...asset, modelJson: result.modelJson };
  });
  return {
    map: changed ? { ...map, assets } : map,
    stats: { entries, pairChecks, resolvedPairs, adjustedNodes, maxDepthLayer, adjustedAssets }
  };
}

function collectPrimitiveEntries(nodes: ModelNode[]): PrimitiveEntry[] {
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const worldMatrices = new Map<ModelNode, THREE.Matrix4>();
  const visiting = new Set<ModelNode>();

  const worldMatrixFor = (node: ModelNode): THREE.Matrix4 => {
    const cached = worldMatrices.get(node);
    if (cached) return cached;
    const local = localMatrixFor(node);
    const parent = node.parent ? nodesById.get(node.parent) : undefined;
    if (!parent || visiting.has(node)) {
      worldMatrices.set(node, local);
      return local;
    }
    visiting.add(node);
    const parentWorld = worldMatrixFor(parent);
    visiting.delete(node);
    const world = parentWorld.clone().multiply(local);
    worldMatrices.set(node, world);
    return world;
  };

  const entries: PrimitiveEntry[] = [];
  for (const node of nodes) {
    const mesh = node.mesh;
    if (!mesh) continue;
    const params = mesh.params ?? {};
    const matrixWorld = worldMatrixFor(node);
    if (mesh.type === 'box') {
      const width = dimension(params.width);
      const height = dimension(params.height);
      const depth = dimension(params.depth);
      entries.push({
        node,
        type: 'box',
        width,
        height,
        depth,
        volume: width * height * depth,
        matrixWorld
      });
    } else if (mesh.type === 'cylinder') {
      const radius = numberOr(params.radiusTop ?? params.radius, 1);
      const height = dimension(params.height);
      entries.push({
        node,
        type: 'cylinder',
        radiusTop: radius,
        radiusBottom: radius,
        height,
        volume: Math.PI * radius * radius * height,
        matrixWorld
      });
    } else if (mesh.type === 'cone') {
      const radius = dimension(params.radius);
      const height = dimension(params.height);
      entries.push({
        node,
        type: 'cone',
        radius,
        height,
        volume: Math.PI * radius * radius * height / 3,
        matrixWorld
      });
    } else if (mesh.type === 'wedge') {
      const width = dimension(params.width);
      const height = dimension(params.height);
      const depth = dimension(params.depth);
      entries.push({
        node,
        type: 'wedge',
        width,
        height,
        depth,
        volume: width * height * depth / 2,
        matrixWorld
      });
    }
  }
  return entries;
}

function hasCoplanarOverlap(first: PrimitiveEntry, second: PrimitiveEntry): boolean {
  const facesA = worldFaces(first);
  const facesB = worldFaces(second);
  for (const faceA of facesA) {
    for (const faceB of facesB) {
      // 仅同向共面才会真正闪面;反向贴合面(装饰底面贴基座顶面)被背面剔除/遮挡,
      // 若按反向法线推移动会把薄装饰层压进基座(房间地毯图案消失的直接原因)。
      if (faceA.normal.dot(faceB.normal) < COPLANAR_NORMAL_DOT) continue;
      const distance = Math.abs(faceB.normal.dot(
        new THREE.Vector3().subVectors(faceA.center, faceB.center)
      ));
      if (distance > COPLANAR_DISTANCE_EPSILON) continue;
      if (facesOverlap2D(faceA, faceB)) return true;
    }
  }
  return false;
}

function worldFaces(entry: PrimitiveEntry): PrimitiveFace[] {
  if (entry.type === 'box') return boxWorldFaces(entry);
  const rotation = new THREE.Matrix4().extractRotation(entry.matrixWorld);
  const worldPosition = new THREE.Vector3().setFromMatrixPosition(entry.matrixWorld);
  if (entry.type === 'cylinder') {
    const along = new THREE.Vector3(0, 1, 0).applyMatrix4(rotation).normalize();
    const halfHeight = entry.height / 2;
    return [
      {
        type: 'circle',
        normal: along.clone(),
        center: worldPosition.clone().addScaledVector(along, halfHeight),
        radius: entry.radiusTop
      },
      {
        type: 'circle',
        normal: along.clone().negate(),
        center: worldPosition.clone().addScaledVector(along, -halfHeight),
        radius: entry.radiusBottom
      }
    ];
  }
  if (entry.type === 'cone') {
    const tip = new THREE.Vector3(0, 1, 0).applyMatrix4(rotation).normalize();
    return [{
      type: 'circle',
      normal: tip.clone().negate(),
      center: worldPosition.clone().addScaledVector(tip, -entry.height / 2),
      radius: entry.radius
    }];
  }
  return wedgeWorldFaces(entry, rotation);
}

function boxWorldFaces(entry: BoxPrimitive): RectFace[] {
  const halfWidth = entry.width / 2;
  const halfHeight = entry.height / 2;
  const halfDepth = entry.depth / 2;
  const rotation = new THREE.Matrix4().extractRotation(entry.matrixWorld);
  const faces = [
    { normal: [1, 0, 0], center: [halfWidth, 0, 0], corners: [[halfWidth, halfHeight, halfDepth], [halfWidth, halfHeight, -halfDepth], [halfWidth, -halfHeight, halfDepth], [halfWidth, -halfHeight, -halfDepth]] },
    { normal: [-1, 0, 0], center: [-halfWidth, 0, 0], corners: [[-halfWidth, halfHeight, halfDepth], [-halfWidth, halfHeight, -halfDepth], [-halfWidth, -halfHeight, halfDepth], [-halfWidth, -halfHeight, -halfDepth]] },
    { normal: [0, 1, 0], center: [0, halfHeight, 0], corners: [[halfWidth, halfHeight, halfDepth], [halfWidth, halfHeight, -halfDepth], [-halfWidth, halfHeight, halfDepth], [-halfWidth, halfHeight, -halfDepth]] },
    { normal: [0, -1, 0], center: [0, -halfHeight, 0], corners: [[halfWidth, -halfHeight, halfDepth], [halfWidth, -halfHeight, -halfDepth], [-halfWidth, -halfHeight, halfDepth], [-halfWidth, -halfHeight, -halfDepth]] },
    { normal: [0, 0, 1], center: [0, 0, halfDepth], corners: [[halfWidth, halfHeight, halfDepth], [halfWidth, -halfHeight, halfDepth], [-halfWidth, halfHeight, halfDepth], [-halfWidth, -halfHeight, halfDepth]] },
    { normal: [0, 0, -1], center: [0, 0, -halfDepth], corners: [[halfWidth, halfHeight, -halfDepth], [halfWidth, -halfHeight, -halfDepth], [-halfWidth, halfHeight, -halfDepth], [-halfWidth, -halfHeight, -halfDepth]] }
  ];
  return faces.map((face) => rectFace(face, entry.matrixWorld, rotation));
}

function wedgeWorldFaces(entry: WedgePrimitive, rotation: THREE.Matrix4): RectFace[] {
  const halfWidth = entry.width / 2;
  const halfHeight = entry.height / 2;
  const halfDepth = entry.depth / 2;
  const faces = [
    { normal: [0, -1, 0], center: [0, -halfHeight, 0], corners: [[halfWidth, -halfHeight, halfDepth], [halfWidth, -halfHeight, -halfDepth], [-halfWidth, -halfHeight, halfDepth], [-halfWidth, -halfHeight, -halfDepth]] },
    { normal: [0, 0, -1], center: [0, 0, -halfDepth], corners: [[halfWidth, halfHeight, -halfDepth], [halfWidth, -halfHeight, -halfDepth], [-halfWidth, halfHeight, -halfDepth], [-halfWidth, -halfHeight, -halfDepth]] },
    { normal: [halfHeight, halfWidth, 0], center: [0, 0, 0], corners: [[-halfWidth, halfHeight, halfDepth], [-halfWidth, halfHeight, -halfDepth], [halfWidth, -halfHeight, halfDepth], [halfWidth, -halfHeight, -halfDepth]] },
    { normal: [-1, 0, 0], center: [-halfWidth, 0, 0], corners: [[-halfWidth, halfHeight, halfDepth], [-halfWidth, halfHeight, -halfDepth], [-halfWidth, -halfHeight, halfDepth]] },
    { normal: [0, 0, 1], center: [0, 0, halfDepth], corners: [[halfWidth, halfHeight, halfDepth], [halfWidth, -halfHeight, halfDepth], [-halfWidth, halfHeight, halfDepth], [-halfWidth, -halfHeight, halfDepth]] }
  ];
  return faces.map((face) => rectFace(face, entry.matrixWorld, rotation));
}

function rectFace(
  face: { normal: number[]; center: number[]; corners: number[][] },
  matrixWorld: THREE.Matrix4,
  rotation: THREE.Matrix4
): RectFace {
  return {
    type: 'rect',
    normal: new THREE.Vector3(face.normal[0], face.normal[1], face.normal[2]).applyMatrix4(rotation).normalize(),
    center: new THREE.Vector3(face.center[0], face.center[1], face.center[2]).applyMatrix4(matrixWorld),
    corners: face.corners.map((corner) => (
      new THREE.Vector3(corner[0], corner[1], corner[2]).applyMatrix4(matrixWorld)
    ))
  };
}

function facesOverlap2D(first: PrimitiveFace, second: PrimitiveFace): boolean {
  if (first.type === 'circle' && second.type === 'circle') {
    return first.center.distanceTo(second.center)
      <= first.radius + second.radius + COPLANAR_OVERLAP_EPSILON;
  }
  if (first.type === 'circle' && second.type === 'rect') {
    return circleRectOverlap2D(first, second, first.normal);
  }
  if (first.type === 'rect' && second.type === 'circle') {
    return circleRectOverlap2D(second, first, first.normal);
  }
  if (first.type !== 'rect' || second.type !== 'rect') return false;
  return rectsOverlap2D(first.corners, second.corners, first.normal);
}

function circleRectOverlap2D(circle: CircleFace, rect: RectFace, planeNormal: THREE.Vector3): boolean {
  const [u, v] = planeAxes(planeNormal);
  const projected = rect.corners.map((corner) => ({ u: corner.dot(u), v: corner.dot(v) }));
  const circleU = circle.center.dot(u);
  const circleV = circle.center.dot(v);
  const minU = Math.min(...projected.map((point) => point.u));
  const maxU = Math.max(...projected.map((point) => point.u));
  const minV = Math.min(...projected.map((point) => point.v));
  const maxV = Math.max(...projected.map((point) => point.v));
  const closestU = Math.max(minU, Math.min(circleU, maxU));
  const closestV = Math.max(minV, Math.min(circleV, maxV));
  return Math.hypot(circleU - closestU, circleV - closestV)
    <= circle.radius + COPLANAR_OVERLAP_EPSILON;
}

function rectsOverlap2D(
  cornersA: THREE.Vector3[],
  cornersB: THREE.Vector3[],
  planeNormal: THREE.Vector3
): boolean {
  const [u, v] = planeAxes(planeNormal);
  const projectedA = cornersA.map((corner) => ({ u: corner.dot(u), v: corner.dot(v) }));
  const projectedB = cornersB.map((corner) => ({ u: corner.dot(u), v: corner.dot(v) }));
  const edges = [
    edgeBetween(projectedA[0], projectedA[1]),
    edgeBetween(projectedA[0], projectedA[2]),
    edgeBetween(projectedB[0], projectedB[1]),
    edgeBetween(projectedB[0], projectedB[2])
  ];
  const axes = edges.flatMap((edge) => {
    const length = Math.hypot(edge.u, edge.v);
    return length < COPLANAR_OVERLAP_EPSILON
      ? []
      : [{ u: -edge.v / length, v: edge.u / length }];
  });
  for (const axis of axes) {
    const projectionA = projectedA.map((point) => point.u * axis.u + point.v * axis.v);
    const projectionB = projectedB.map((point) => point.u * axis.u + point.v * axis.v);
    if (
      Math.max(...projectionA) <= Math.min(...projectionB) + COPLANAR_OVERLAP_EPSILON
      || Math.max(...projectionB) <= Math.min(...projectionA) + COPLANAR_OVERLAP_EPSILON
    ) return false;
  }
  return true;
}

function planeAxes(normal: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
  const u = Math.abs(normal.y) < COPLANAR_NORMAL_DOT
    ? new THREE.Vector3().crossVectors(normal, new THREE.Vector3(0, 1, 0)).normalize()
    : new THREE.Vector3().crossVectors(normal, new THREE.Vector3(1, 0, 0)).normalize();
  return [u, new THREE.Vector3().crossVectors(normal, u)];
}

function edgeBetween(
  first: { u: number; v: number },
  second: { u: number; v: number }
): { u: number; v: number } {
  return { u: second.u - first.u, v: second.v - first.v };
}

function localMatrixFor(node: ModelNode): THREE.Matrix4 {
  const position = readPosition(node.transform?.pos);
  const quaternion = readQuaternion(node.transform?.quat);
  const scale = readScale(node.transform?.scale);
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...position),
    new THREE.Quaternion(...quaternion),
    new THREE.Vector3(...scale)
  );
}

function readPosition(value: unknown): [number, number, number] {
  return readTuple3(value, [0, 0, 0]);
}

function readScale(value: unknown): [number, number, number] {
  const scale = readTuple3(value, [1, 1, 1]);
  return scale.every((component) => component > 0) ? scale : [1, 1, 1];
}

function readQuaternion(value: unknown): [number, number, number, number] {
  if (!Array.isArray(value) || value.length < 4) return [0, 0, 0, 1];
  return [
    numberOr(value[0], 0),
    numberOr(value[1], 0),
    numberOr(value[2], 0),
    numberOr(value[3], 1)
  ];
}

function readTuple3(value: unknown, fallback: [number, number, number]): [number, number, number] {
  if (!Array.isArray(value) || value.length < 3) return [...fallback];
  return [
    numberOr(value[0], fallback[0]),
    numberOr(value[1], fallback[1]),
    numberOr(value[2], fallback[2])
  ];
}

function dimension(value: unknown): number {
  return numberOr(value, 1) || 1;
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isModelNode(value: unknown): value is ModelNode {
  return isRecord(value) && typeof value.id === 'string';
}
