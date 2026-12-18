import * as THREE from 'three';
import {
  foundationBoundary,
  foundationStepRange,
  foundationTopHeight,
  foundationWalkHeight,
  type MapFoundation
} from '../shared/mapFoundation';
import { sampleTerrainHeight, type EditableMap, type MapObject } from '../shared/map';

/** Local-space foundation mesh. walkSurface replaces stair treads with their ramp so capsules can climb them. */
export function buildFoundationGeometry(map: EditableMap, object: MapObject, walkSurface = false): THREE.BufferGeometry | null {
  const source = object.foundation!;
  const foundation: MapFoundation = walkSurface && source.top === 'steps' ? { ...source, top: 'slope' } : source;
  const topAt = (x: number, z: number) => walkSurface ? foundationWalkHeight(source, x, z) : foundationTopHeight(source, x, z);
  if (foundation.shape === 'path') return buildPathFoundationGeometry(map, object, foundation, topAt);
  const boundary = foundationBoundary(foundation);
  if (boundary.length < 3) return null;
  const scaleX = object.transform.scale[0] * object.transform.size[0];
  const scaleY = object.transform.scale[1] * object.transform.size[1];
  const scaleZ = object.transform.scale[2] * object.transform.size[2];
  const yaw = object.transform.rotation[1];
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const top = boundary.map(([x, z]): [number, number, number] => [x, topAt(x, z), z]);
  const bottomAt = (x: number, y: number, z: number): [number, number, number] => {
    const scaledX = x * scaleX;
    const scaledZ = z * scaleZ;
    const worldX = object.transform.position[0] + scaledX * cos + scaledZ * sin;
    const worldZ = object.transform.position[2] - scaledX * sin + scaledZ * cos;
    const terrainY = sampleTerrainHeight(map, worldX, worldZ);
    const localTerrainY = (terrainY - object.transform.position[1]) / Math.max(0.001, scaleY);
    if (foundation.support === 'deck') return [x, y - foundation.thickness, z];
    return [x, Math.max(y - foundation.maxThickness, Math.min(y - foundation.thickness, localTerrainY)), z];
  };
  const bottom = top.map(([x, y, z]) => bottomAt(x, y, z));
  const vertices: number[] = [...top, ...bottom].flat();
  const indices: number[] = [];
  const triangles = THREE.ShapeUtils.triangulateShape(
    boundary.map(([x, z]) => new THREE.Vector2(x, z)),
    []
  );
  for (const [a, b, c] of triangles) {
    if (foundation.top !== 'steps') indices.push(a, c, b);
    indices.push(boundary.length + a, boundary.length + b, boundary.length + c);
  }
  if (foundation.top === 'steps') {
    appendSteppedFoundationTop(vertices, indices, boundary, triangles, foundation);
    appendSteppedFoundationWalls(vertices, indices, boundary, foundation, bottomAt);
  } else {
    for (let index = 0; index < boundary.length; index += 1) {
      const next = (index + 1) % boundary.length;
      indices.push(index, next, boundary.length + index, next, boundary.length + next, boundary.length + index);
    }
  }
  if (foundation.support === 'deck') appendDeckPosts(map, object, boundary, topAt, vertices, indices);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function buildPathFoundationGeometry(
  map: EditableMap,
  object: MapObject,
  foundation: MapFoundation,
  topAt: (x: number, z: number) => number
): THREE.BufferGeometry | null {
  const boundary = foundationBoundary(foundation);
  const count = Math.floor(boundary.length / 2);
  if (count < 2) return null;
  const left = boundary.slice(0, count);
  const right = boundary.slice(count).reverse();
  const scaleX = object.transform.scale[0] * object.transform.size[0];
  const scaleY = object.transform.scale[1] * object.transform.size[1];
  const scaleZ = object.transform.scale[2] * object.transform.size[2];
  const yaw = object.transform.rotation[1];
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const vertices: number[] = [];
  const indices: number[] = [];
  const bottomAt = (point: [number, number], y: number): [number, number, number] => {
    const scaledX = point[0] * scaleX;
    const scaledZ = point[1] * scaleZ;
    const worldX = object.transform.position[0] + scaledX * cos + scaledZ * sin;
    const worldZ = object.transform.position[2] - scaledX * sin + scaledZ * cos;
    const terrainY = sampleTerrainHeight(map, worldX, worldZ);
    const localTerrainY = (terrainY - object.transform.position[1]) / Math.max(0.001, scaleY);
    if (foundation.support === 'deck') return [point[0], y - foundation.thickness, point[1]];
    return [point[0], Math.max(y - foundation.maxThickness, Math.min(y - foundation.thickness, localTerrainY)), point[1]];
  };
  const segmentCount = foundation.closed ? count : count - 1;
  const [stepMin, stepMax] = foundationStepRange(foundation);
  const stepSpan = (stepMax - stepMin) / Math.max(1, foundation.stepCount);
  for (let index = 0; index < segmentCount; index += 1) {
    const next = (index + 1) % count;
    const startLeft = left[index];
    const startRight = right[index];
    const endLeft = left[next];
    const endRight = right[next];
    const cuts = [0, 1];
    if (foundation.top === 'steps' && stepSpan > 0.001) {
      const startCenter: [number, number] = [(startLeft[0] + startRight[0]) / 2, (startLeft[1] + startRight[1]) / 2];
      const endCenter: [number, number] = [(endLeft[0] + endRight[0]) / 2, (endLeft[1] + endRight[1]) / 2];
      const startProjection = startCenter[0] * Math.sin(foundation.slopeDirection) + startCenter[1] * Math.cos(foundation.slopeDirection);
      const endProjection = endCenter[0] * Math.sin(foundation.slopeDirection) + endCenter[1] * Math.cos(foundation.slopeDirection);
      for (let step = 1; step < foundation.stepCount; step += 1) {
        const threshold = stepMin + stepSpan * step;
        const t = (threshold - startProjection) / (endProjection - startProjection);
        if (t > 0.001 && t < 0.999) cuts.push(t);
      }
    }
    cuts.sort((a, b) => a - b);
    for (let part = 0; part < cuts.length - 1; part += 1) {
      const from = cuts[part];
      const to = cuts[part + 1];
      const la = lerpFoundationPoint(startLeft, endLeft, from);
      const ra = lerpFoundationPoint(startRight, endRight, from);
      const lb = lerpFoundationPoint(startLeft, endLeft, to);
      const rb = lerpFoundationPoint(startRight, endRight, to);
      const center: [number, number] = [(la[0] + ra[0] + lb[0] + rb[0]) / 4, (la[1] + ra[1] + lb[1] + rb[1]) / 4];
      const stepY = foundation.top === 'steps' ? topAt(center[0], center[1]) : null;
      const topLa = [la[0], stepY ?? topAt(la[0], la[1]), la[1]] as [number, number, number];
      const topRa = [ra[0], stepY ?? topAt(ra[0], ra[1]), ra[1]] as [number, number, number];
      const topLb = [lb[0], stepY ?? topAt(lb[0], lb[1]), lb[1]] as [number, number, number];
      const topRb = [rb[0], stepY ?? topAt(rb[0], rb[1]), rb[1]] as [number, number, number];
      const bottomLa = bottomAt(la, topLa[1]);
      const bottomRa = bottomAt(ra, topRa[1]);
      const bottomLb = bottomAt(lb, topLb[1]);
      const bottomRb = bottomAt(rb, topRb[1]);
      appendFoundationFace(vertices, indices, [topLa, topRa, topRb, topLb], true);
      appendFoundationFace(vertices, indices, [bottomLa, bottomLb, bottomRb, bottomRa], false);
      appendFoundationFace(vertices, indices, [topLa, topLb, bottomLb, bottomLa], false);
      appendFoundationFace(vertices, indices, [topRa, bottomRa, bottomRb, topRb], false);
      const isOpenStart = !foundation.closed && index === 0 && part === 0;
      const isOpenEnd = !foundation.closed && index === segmentCount - 1 && part === cuts.length - 2;
      if (foundation.top === 'steps' || isOpenStart || isOpenEnd) {
        appendFoundationFace(vertices, indices, [topLa, bottomLa, bottomRa, topRa], false);
        appendFoundationFace(vertices, indices, [topLb, topRb, bottomRb, bottomLb], false);
      }
    }
  }
  if (foundation.support === 'deck') appendDeckPosts(map, object, boundary, topAt, vertices, indices);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

function appendFoundationFace(
  vertices: number[],
  indices: number[],
  points: Array<[number, number, number]>,
  upward: boolean
): void {
  const offset = vertices.length / 3;
  vertices.push(...points.flat());
  const a = new THREE.Vector3(...points[0]);
  const b = new THREE.Vector3(...points[1]);
  const c = new THREE.Vector3(...points[2]);
  const normalY = b.clone().sub(a).cross(c.clone().sub(a)).y;
  const forward = normalY >= 0;
  const reverse = upward ? !forward : forward;
  indices.push(...(reverse
    ? [offset, offset + 2, offset + 1, offset, offset + 3, offset + 2]
    : [offset, offset + 1, offset + 2, offset, offset + 2, offset + 3]));
}

function lerpFoundationPoint(
  start: [number, number],
  end: [number, number],
  t: number
): [number, number] {
  return [start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t];
}

function appendSteppedFoundationTop(
  vertices: number[],
  indices: number[],
  boundary: Array<[number, number]>,
  triangles: number[][],
  foundation: MapFoundation
): void {
  const [min, max] = foundationStepRange(foundation);
  const sin = Math.sin(foundation.slopeDirection);
  const cos = Math.cos(foundation.slopeDirection);
  const bandSize = (max - min) / foundation.stepCount;
  for (let step = 0; step < foundation.stepCount; step += 1) {
    const bandMin = min + bandSize * step;
    const bandMax = step === foundation.stepCount - 1 ? max + 1e-6 : bandMin + bandSize;
    const height = step * foundation.stepHeight;
    for (const triangle of triangles) {
      let polygon = triangle.map((index) => boundary[index]);
      polygon = clipFoundationPolygon(polygon, sin, cos, bandMin, true);
      polygon = clipFoundationPolygon(polygon, sin, cos, bandMax, false);
      if (polygon.length < 3) continue;
      const area = polygon.reduce((sum, point, index) => {
        const next = polygon[(index + 1) % polygon.length];
        return sum + point[0] * next[1] - next[0] * point[1];
      }, 0);
      if (Math.abs(area) < 1e-8) continue;
      const start = vertices.length / 3;
      for (const [x, z] of polygon) vertices.push(x, height, z);
      for (let index = 1; index < polygon.length - 1; index += 1) {
        if (area > 0) indices.push(start, start + index + 1, start + index);
        else indices.push(start, start + index, start + index + 1);
      }
    }
  }
}

function appendSteppedFoundationWalls(
  vertices: number[],
  indices: number[],
  boundary: Array<[number, number]>,
  foundation: MapFoundation,
  bottomAt: (x: number, y: number, z: number) => [number, number, number]
): void {
  const [min, max] = foundationStepRange(foundation);
  const sin = Math.sin(foundation.slopeDirection);
  const cos = Math.cos(foundation.slopeDirection);
  const bandSize = (max - min) / foundation.stepCount;
  for (let edge = 0; edge < boundary.length; edge += 1) {
    const start = boundary[edge];
    const end = boundary[(edge + 1) % boundary.length];
    for (let step = 0; step < foundation.stepCount; step += 1) {
      const clipped = clipFoundationSegment(
        start, end, sin, cos,
        min + bandSize * step,
        step === foundation.stepCount - 1 ? max + 1e-6 : min + bandSize * (step + 1)
      );
      if (!clipped) continue;
      const height = step * foundation.stepHeight;
      const bottomStart = bottomAt(clipped[0][0], height, clipped[0][1]);
      const bottomEnd = bottomAt(clipped[1][0], height, clipped[1][1]);
      const offset = vertices.length / 3;
      vertices.push(
        clipped[0][0], height, clipped[0][1],
        clipped[1][0], height, clipped[1][1],
        ...bottomStart, ...bottomEnd
      );
      indices.push(offset, offset + 1, offset + 2, offset + 1, offset + 3, offset + 2);
    }
  }
  for (let step = 1; step < foundation.stepCount; step += 1) {
    const threshold = min + bandSize * step;
    const crossings: Array<{ point: [number, number]; tangent: number }> = [];
    for (let edge = 0; edge < boundary.length; edge += 1) {
      const start = boundary[edge];
      const end = boundary[(edge + 1) % boundary.length];
      const startProjection = start[0] * sin + start[1] * cos;
      const endProjection = end[0] * sin + end[1] * cos;
      if (!((startProjection < threshold && endProjection >= threshold)
        || (endProjection < threshold && startProjection >= threshold))) continue;
      const t = (threshold - startProjection) / (endProjection - startProjection);
      const point: [number, number] = [
        start[0] + (end[0] - start[0]) * t,
        start[1] + (end[1] - start[1]) * t
      ];
      crossings.push({ point, tangent: point[0] * cos - point[1] * sin });
    }
    crossings.sort((a, b) => a.tangent - b.tangent);
    for (let index = 0; index + 1 < crossings.length; index += 2) {
      const low = (step - 1) * foundation.stepHeight;
      const high = step * foundation.stepHeight;
      const a = crossings[index].point;
      const b = crossings[index + 1].point;
      const offset = vertices.length / 3;
      vertices.push(a[0], low, a[1], a[0], high, a[1], b[0], high, b[1], b[0], low, b[1]);
      indices.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3);
    }
  }
}

function clipFoundationPolygon(
  polygon: Array<[number, number]>,
  sin: number,
  cos: number,
  threshold: number,
  keepAbove: boolean
): Array<[number, number]> {
  const result: Array<[number, number]> = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const start = polygon[index];
    const end = polygon[(index + 1) % polygon.length];
    const startDistance = start[0] * sin + start[1] * cos - threshold;
    const endDistance = end[0] * sin + end[1] * cos - threshold;
    const startInside = keepAbove ? startDistance >= -1e-8 : startDistance <= 1e-8;
    const endInside = keepAbove ? endDistance >= -1e-8 : endDistance <= 1e-8;
    if (startInside) result.push(start);
    if (startInside === endInside) continue;
    const t = startDistance / (startDistance - endDistance);
    result.push([start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]);
  }
  return result;
}

function clipFoundationSegment(
  start: [number, number],
  end: [number, number],
  sin: number,
  cos: number,
  min: number,
  max: number
): [[number, number], [number, number]] | null {
  const startProjection = start[0] * sin + start[1] * cos;
  const endProjection = end[0] * sin + end[1] * cos;
  const delta = endProjection - startProjection;
  if (Math.abs(delta) < 1e-8) return startProjection >= min && startProjection <= max ? [start, end] : null;
  const first = (min - startProjection) / delta;
  const second = (max - startProjection) / delta;
  const from = Math.max(0, Math.min(first, second));
  const to = Math.min(1, Math.max(first, second));
  if (to - from < 1e-8) return null;
  return [
    [start[0] + (end[0] - start[0]) * from, start[1] + (end[1] - start[1]) * from],
    [start[0] + (end[0] - start[0]) * to, start[1] + (end[1] - start[1]) * to]
  ];
}

const POST_SIZE = 0.28;
const POST_SPACING = 3;
const POST_INSET = 0.3;

/**
 * Square posts from a raised deck's underside down to the terrain: at outline corners and at most
 * POST_SPACING apart along the edges, inset so they stay under the slab. They share the mesh, so the
 * collision world blocks them exactly where they are drawn.
 */
function appendDeckPosts(
  map: EditableMap,
  object: MapObject,
  boundary: Array<[number, number]>,
  topAt: (x: number, z: number) => number,
  vertices: number[],
  indices: number[]
): void {
  const foundation = object.foundation!;
  if (foundation.posts === 'none') return;
  const { position, rotation, scale, size } = object.transform;
  const sx = scale[0] * size[0];
  const sy = Math.max(0.001, scale[1] * size[1]);
  const sz = scale[2] * size[2];
  const cos = Math.cos(rotation[1]);
  const sin = Math.sin(rotation[1]);
  // Work in local metres so spacing and post size ignore object scale.
  const ring = boundary.map(([x, z]): [number, number] => [x * sx, z * sz]);
  const count = ring.length;
  if (count < 3) return;
  const area = ring.reduce((sum, [x, z], index) => {
    const [nx, nz] = ring[(index + 1) % count];
    return sum + x * nz - nx * z;
  }, 0);
  const inward = area > 0 ? 1 : -1;
  const normal = (a: [number, number], b: [number, number]): [number, number] => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / length * inward, (b[0] - a[0]) / length * inward];
  };
  const turns = ring.map((point, index) => {
    const previous = ring[(index - 1 + count) % count];
    const next = ring[(index + 1) % count];
    const a = Math.atan2(point[1] - previous[1], point[0] - previous[0]);
    const b = Math.atan2(next[1] - point[1], next[0] - point[0]);
    return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
  });
  let corners = ring.map((_, index) => index).filter((index) => turns[index] > Math.PI / 4);
  // Curved outlines (capsules, rounded paths) have no sharp corners: space posts evenly from vertex 0.
  if (corners.length < 2) corners = [0];
  const posts: Array<[number, number]> = [];
  corners.forEach((corner, cornerIndex) => {
    const end = corners[(cornerIndex + 1) % corners.length];
    const chain: Array<[number, number]> = [ring[corner]];
    for (let index = (corner + 1) % count; ; index = (index + 1) % count) {
      chain.push(ring[index]);
      if (index === end) break;
    }
    const lengths = chain.slice(1).map((point, index) => Math.hypot(point[0] - chain[index][0], point[1] - chain[index][1]));
    const total = lengths.reduce((sum, value) => sum + value, 0);
    const segments = foundation.posts === 'corners' ? (corners.length === 1 ? 4 : 1)
      : Math.max(1, Math.ceil(total / POST_SPACING));
    for (let segment = 0; segment < segments; segment += 1) {
      let distance = total * segment / segments;
      let edge = 0;
      while (edge < lengths.length - 1 && distance > lengths[edge]) distance -= lengths[edge++];
      const a = chain[edge];
      const b = chain[edge + 1];
      const t = lengths[edge] > 0 ? distance / lengths[edge] : 0;
      let [nx, nz] = normal(a, b);
      if (segment === 0 && edge === 0) {
        // Corner posts sit on the bisector of both edges.
        const previous = ring[(corner - 1 + count) % count];
        const [px, pz] = normal(previous, a);
        const length = Math.hypot(nx + px, nz + pz) || 1;
        [nx, nz] = [(nx + px) / length, (nz + pz) / length];
      }
      posts.push([a[0] + (b[0] - a[0]) * t + nx * POST_INSET, a[1] + (b[1] - a[1]) * t + nz * POST_INSET]);
    }
  });
  const half = POST_SIZE / 2;
  for (const [mx, mz] of posts) {
    const lx = mx / sx;
    const lz = mz / sz;
    const worldX = position[0] + mx * cos + mz * sin;
    const worldZ = position[2] - mx * sin + mz * cos;
    const bottom = (sampleTerrainHeight(map, worldX, worldZ) - position[1]) / sy - 0.05;
    const top = topAt(lx, lz) - foundation.thickness;
    if (top - bottom < 0.5) continue;
    const x0 = (mx - half) / sx, x1 = (mx + half) / sx, z0 = (mz - half) / sz, z1 = (mz + half) / sz;
    // Explicit outward winding: appendFoundationFace orients by normal.y, which is undefined for walls.
    for (const quad of [
      [[x0, top, z0], [x1, top, z0], [x1, bottom, z0], [x0, bottom, z0]],
      [[x1, top, z0], [x1, top, z1], [x1, bottom, z1], [x1, bottom, z0]],
      [[x1, top, z1], [x0, top, z1], [x0, bottom, z1], [x1, bottom, z1]],
      [[x0, top, z1], [x0, top, z0], [x0, bottom, z0], [x0, bottom, z1]]
    ]) {
      const offset = vertices.length / 3;
      vertices.push(...quad.flat());
      indices.push(offset, offset + 1, offset + 2, offset, offset + 2, offset + 3);
    }
  }
}
