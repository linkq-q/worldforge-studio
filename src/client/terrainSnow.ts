import { applyPisteSnow } from './pisteSnow';
import * as THREE from 'three';
import { sampleTerrainHeight, type EditableMap } from '../shared/map';
import { isPointInsidePlayableArea, pointInPolygon } from '../shared/mapLayout';
import { buildTerraceMesh, isTerraceTerrain } from '../shared/terrainTerrace';
import { visualZoneWeight } from '../shared/visualDirection';

/** R: coverage, G: shallow wind-shaped relief, B: grain roughness. No geometry. */
export function createTerrainSnowTexture(map: EditableMap): THREE.DataTexture {
  const snow = map.visualSemantics.zones.filter(zone => zone.tags.includes('snow') && zone.marking !== 'ski-sport' && zone.marking !== 'ski-cruise');
  const exposed = map.visualSemantics.zones.filter(zone => zone.tags.includes('soil') || zone.tags.includes('paving'));
  const size = snow.length ? 512 : 1;
  const pixels = new Uint8Array(size * size * 4);
  const phase = (map.seed % 997) / 997 * Math.PI * 2;
  for (let row = 0; row < size; row += 1) {
    const z = ((row + 0.5) / size - 0.5) * map.box.size[2];
    for (let col = 0; col < size; col += 1) {
      const x = ((col + 0.5) / size - 0.5) * map.box.size[0];
      let coverage = 0;
      // The usual inward feather leaves bare strips along the map rim and every shared polygon edge.
      for (const zone of snow) {
        const weight = zone.region?.kind === 'polygon'
          ? (pointInPolygon(x, z, zone.region.points) ? zone.intensity : 0)
          : visualZoneWeight(zone, x, z);
        coverage = Math.max(coverage, weight);
        if (coverage === 1) break;
      }
      let road = 0;
      if (coverage > 0) for (const zone of exposed) road = Math.max(road, visualZoneWeight(zone, x, z));
      const warp = Math.sin(x * 0.19 + phase) * 1.6 + Math.sin(z * 0.24 - phase);
      const relief = 0.5 + Math.sin(x * 0.95 + z * 0.25 + warp) * 0.18
        + Math.sin(x * 1.9 + z * 0.35 + warp * 2) * 0.1 + Math.sin(z * 2.3 - x * 0.5) * 0.08;
      const grain = Math.sin(x * 39.7 + z * 17.3 + phase) * Math.sin(z * 41.1 - x * 13.7);
      const offset = (row * size + col) * 4;
      pixels[offset] = Math.round(coverage * (1 - road) * 255);
      pixels[offset + 1] = Math.round(relief * 255);
      pixels[offset + 2] = Math.round((0.5 + grain * 0.5) * 255);
      pixels[offset + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.name = 'terrain-snow-coverage-relief';
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}


// Props and players stand on the original terrain. Leave low ski gear visible above the dusting.
export const SNOW_LAYER_THICKNESS = 1 / 32;

// Snow is a separate, vertex-coloured mesh. Use metre-scale relief on the
// underlying field, not the sharp outline of every terrace or a route mask.
function shadeManduckSnow(map: EditableMap, positions: number[], colors: number[]) {
  if (map.world || !map.visualSemantics.zones.some(z => z.id === 'manduck:ground-base' && z.tags.includes('snow'))) return;
  let low = Infinity, high = -Infinity;
  for (const height of map.terrain.heights) {
    low = Math.min(low, height);
    high = Math.max(high, height);
  }
  const strength = THREE.MathUtils.smoothstep(high - low, .3, 3);
  if (!strength) return;
  const field = { ...map, terrain: { ...map.terrain, style: undefined } };
  const height = (x: number, z: number) => sampleTerrainHeight(field, x, z);
  const radius = THREE.MathUtils.clamp(Math.min(map.box.size[0], map.box.size[2]) * .08, 2.5, 5);
  const inner = radius / 3;
  // Filter the broad shading independently from the high-frequency wind relief.
  // A one-cell terrace or a small footprint should not stamp a dark rim in the snow.
  const [width, , depth] = map.box.size;
  const nx = Math.min(96, Math.ceil(width / 2)), nz = Math.min(96, Math.ceil(depth / 2));
  // Broad authored snow surfaces describe packed snow. Navigation guides are
  // diagnostic overlays and must not paint lines on the ground.
  const packed = map.visualSemantics.zones.filter(z => z.tags.includes('snow') &&
    !z.marking && z.region?.kind === 'path' && z.region.width >= 5 && !z.id.startsWith('code:route:'));
  const samples: number[] = [];
  for (let j = 0; j <= nz; j++) for (let k = 0; k <= nx; k++) {
    const x = (k / nx - .5) * width, z = (j / nz - .5) * depth;
    const mid = (4 * height(x, z) + height(x - inner, z) + height(x + inner, z) +
      height(x, z - inner) + height(x, z + inner)) / 8;
    const w = height(x - radius, z), e = height(x + radius, z);
    const n = height(x, z - radius), s = height(x, z + radius);
    const valley = 1 - THREE.MathUtils.smoothstep(mid, low, high);
    const grade = THREE.MathUtils.smoothstep(Math.hypot(e - w, s - n) / (2 * radius), .06, .45);
    const hollow = THREE.MathUtils.clamp(((w + e + n + s) / 4 - mid) / (radius * .18), -1, 1);
    let compression = 0;
    for (const zone of packed) compression = Math.max(compression, visualZoneWeight(zone, x, z, 2));
    const shade = THREE.MathUtils.clamp(.38 * valley + .34 * grade + .5 * hollow, 0, 1);
    samples.push(strength * (shade + (.88 - .54 * shade) * compression));
  }
  const light = { ...map, terrain: { resolutionX: nx + 1, resolutionZ: nz + 1, heights: samples } };
  const dx = width / (2 * nx), dz = depth / (2 * nz);
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], z = positions[i + 2];
    const shade = (sampleTerrainHeight(light, x - dx, z - dz) + sampleTerrainHeight(light, x + dx, z - dz) +
      sampleTerrainHeight(light, x - dx, z + dz) + sampleTerrainHeight(light, x + dx, z + dz)) / 4;
    colors[i] *= 1 - .66 * shade;
    colors[i + 1] *= 1 - .52 * shade;
    colors[i + 2] *= 1 - .31 * shade;
  }
}

/** One continuous skin with shared top vertices and side faces only at its boundary. */
export function buildTerrainSnowLayer(
  map: EditableMap,
  field: THREE.DataTexture,
  terrainMaterial: THREE.MeshStandardMaterial,
  terrainPositions?: ArrayLike<number>,
  terrainIndices?: ArrayLike<number>
): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null {
  if (field.image.width === 1 || map.sceneMode === 'indoor') return null;
  const textureSize = field.image.width;
  const data = field.image.data as Uint8Array;
  const nx = Math.min(256, Math.ceil(map.box.size[0] / 0.5));
  const nz = Math.min(256, Math.ceil(map.box.size[2] / 0.5));
  const terrace = isTerraceTerrain(map);
  type Point = { x: number; z: number; mask: number; relief: number; y?: number };
  const sample = (x: number, z: number, y?: number): Point => {
    const col = Math.max(0, Math.min(textureSize - 1, Math.floor((x / map.box.size[0] + 0.5) * textureSize)));
    const row = Math.max(0, Math.min(textureSize - 1, Math.floor((z / map.box.size[2] + 0.5) * textureSize)));
    const offset = (row * textureSize + col) * 4;
    return { x, z, y, mask: terrace || isPointInsidePlayableArea(map.layout, map.box.size, x, z) ? data[offset] / 255 : 0,
      relief: data[offset + 1] / 255 };
  };
  const positions: number[] = [], colors: number[] = [], uvs: number[] = [], indices: number[] = [];
  const vertexIds = new Map<string, number>();
  const edges = new Map<string, { a: number; b: number; count: number }>();
  const vertex = (point: Point, level?: number): number => {
    const key = `${point.x.toFixed(5)},${point.z.toFixed(5)},${level ?? ''}`;
    const known = vertexIds.get(key);
    if (known !== undefined) return known;
    const id = positions.length / 3;
    vertexIds.set(key, id);
    positions.push(point.x, (level ?? point.y ?? sampleTerrainHeight(map, point.x, point.z)) + SNOW_LAYER_THICKNESS, point.z);
    colors.push(0.76 + point.relief * 0.17, 0.84 + point.relief * 0.12, 0.92 + point.relief * 0.07);
    uvs.push(point.x / map.box.size[0] + 0.5, point.z / map.box.size[2] + 0.5);
    return id;
  };
  const triangle = (points: Point[], level?: number): void => {
    const clipped: Point[] = [];
    for (let i = 0; i < 3; i += 1) {
      const a = points[i], b = points[(i + 1) % 3];
      if (a.mask >= 0.5) clipped.push(a);
      if ((a.mask >= 0.5) !== (b.mask >= 0.5)) {
        const t = (0.5 - a.mask) / (b.mask - a.mask);
        clipped.push({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t,
          y: a.y !== undefined && b.y !== undefined ? a.y + (b.y - a.y) * t : undefined,
          mask: 0.5, relief: a.relief + (b.relief - a.relief) * t });
      }
    }
    if (clipped.length < 3) return;
    const ids = clipped.map(point => vertex(point, level));
    for (let i = 1; i < ids.length - 1; i += 1) indices.push(ids[0], ids[i], ids[i + 1]);
    for (let i = 0; i < ids.length; i += 1) {
      const a = ids[i], b = ids[(i + 1) % ids.length];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const edge = edges.get(key);
      if (edge) edge.count += 1;
      else edges.set(key, { a, b, count: 1 });
    }
  };
  // A separate bilinear grid can cut through the renderer's alternating
  // diagonals on steep runs. Interpolate on the actual triangles, including
  // vertices introduced by mask clipping. Retain the previous grid on old maps.
  const indexed = !terrace && terrainPositions && terrainIndices && !map.world &&
    map.visualSemantics.zones.some(z => z.id === 'manduck:ground-base' && z.tags.includes('snow'));
  if (terrace || indexed) {
    const pitch = Math.max(terrace ? .5 : .65, map.box.size[0] / nx, map.box.size[2] / nz);
    const mid = (a: Point, b: Point) => sample((a.x + b.x) / 2, (a.z + b.z) / 2,
      a.y !== undefined && b.y !== undefined ? (a.y + b.y) / 2 : undefined);
    // Keep openings for paths narrower than a terrain cell.
    const cover = (a: Point, b: Point, c: Point, y?: number): void => {
      const width = Math.max(a.x, b.x, c.x) - Math.min(a.x, b.x, c.x);
      const depth = Math.max(a.z, b.z, c.z) - Math.min(a.z, b.z, c.z);
      if (Math.max(width, depth) <= pitch + 1e-5) return triangle([a, b, c], y);
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      cover(a, ab, ca, y);
      cover(ab, b, bc, y);
      cover(ca, bc, c, y);
      cover(ab, bc, ca, y);
    };
    if (indexed && terrainPositions && terrainIndices) {
      const at = (i: number) => sample(terrainPositions[i*3], terrainPositions[i*3+2], terrainPositions[i*3+1]);
      for (let i=0; i<terrainIndices.length; i+=3)
        cover(at(terrainIndices[i]), at(terrainIndices[i+1]), at(terrainIndices[i+2]));
    } else {
      // A cliff has two heights at the same x,z.
      const tops = terrainPositions ?? buildTerraceMesh(map,
        (x, z) => isPointInsidePlayableArea(map.layout, map.box.size, x, z)).tops;
      for (let i = 0; i < tops.length; i += 9) {
        cover(sample(tops[i], tops[i + 2]), sample(tops[i + 3], tops[i + 5]),
          sample(tops[i + 6], tops[i + 8]), tops[i + 1]);
      }
    }
  } else {
    const grid: Point[] = [];
    for (let z = 0; z <= nz; z += 1) for (let x = 0; x <= nx; x += 1) {
      grid.push(sample((x / nx - 0.5) * map.box.size[0], (z / nz - 0.5) * map.box.size[2]));
    }
    for (let z = 0; z < nz; z += 1) for (let x = 0; x < nx; x += 1) {
      const a = z * (nx + 1) + x, b = a + 1, c = a + nx + 1, d = c + 1;
      triangle([grid[a], grid[c], grid[b]]);
      triangle([grid[b], grid[c], grid[d]]);
    }
  }
  if (!indices.length) return null;
  for (const { a, b, count } of edges.values()) {
    if (count !== 1) continue;
    const start = positions.length / 3;
    for (const [id, drop] of [[a, 0], [b, 0], [a, SNOW_LAYER_THICKNESS], [b, SNOW_LAYER_THICKNESS]]) {
      positions.push(positions[id * 3], positions[id * 3 + 1] - drop, positions[id * 3 + 2]);
      colors.push(0.7, 0.79, 0.87);
      uvs.push(uvs[id * 2], uvs[id * 2 + 1]);
    }
    indices.push(start, start + 2, start + 1, start + 1, start + 2, start + 3);
  }
  shadeManduckSnow(map, positions, colors);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // Textures remain owned by the terrain; the layer owns only its geometry and material.
  const mesh = new THREE.Mesh(geometry, terrainMaterial.clone());
  mesh.name = 'terrain-snow-layer';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.thickness = SNOW_LAYER_THICKNESS;
  applyPisteSnow(mesh,map);
  return mesh;
}
