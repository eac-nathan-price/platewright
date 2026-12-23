import type { Matrix, Mesh, StudioObject } from './types';
export interface Bounds { min: [number, number, number]; max: [number, number, number] }
export const multiply = (a: Matrix, b: Matrix): Matrix => Array.from({ length: 16 }, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[k * 4 + (i % 4)]! * b[Math.floor(i / 4) * 4 + k]!, 0));
export function meshBounds(mesh: Mesh, m?: Matrix): Bounds {
  const out: Bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) for (let axis = 0; axis < 3; axis++) {
    const v = m ? m[axis]! * p[i]! + m[4 + axis]! * p[i + 1]! + m[8 + axis]! * p[i + 2]! + m[12 + axis]! : p[i + axis]!;
    if (v < out.min[axis]!) out.min[axis] = v;
    if (v > out.max[axis]!) out.max[axis] = v;
  }
  return out;
}
/** Bounds of what an instance prints: its solid parts, not its modifiers. */
export function instanceBounds(object: StudioObject, matrix: Matrix): Bounds {
  const out: Bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const part of object.parts) {
    if (part.type !== 'normal_part') continue;
    const b = meshBounds(part.mesh, multiply(matrix, part.matrix));
    for (let axis = 0; axis < 3; axis++) { out.min[axis] = Math.min(out.min[axis]!, b.min[axis]!); out.max[axis] = Math.max(out.max[axis]!, b.max[axis]!); }
  }
  return out;
}
/** Moves a mesh so it is centred on X and Y and stands on Z = 0. */
export function seat(mesh: Mesh): Mesh {
  const { min, max } = meshBounds(mesh);
  const shift = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]];
  return { indices: mesh.indices, positions: mesh.positions.map((v, i) => v - shift[i % 3]!) };
}
/** Joins equal corners: the slicer needs to know which triangles share an edge. */
export function weld(triangles: Float32Array): Mesh {
  const seen = new Map<string, number>(), positions: number[] = [], indices: number[] = [];
  for (let i = 0; i + 8 < triangles.length; i += 9) {
    const corners = [0, 3, 6].map((offset) => {
      const [x, y, z] = [triangles[i + offset]!, triangles[i + offset + 1]!, triangles[i + offset + 2]!];
      if (!Number.isFinite(x + y + z)) throw new Error('The model has an invalid number.');
      const key = `${x},${y},${z}`;
      let index = seen.get(key);
      if (index === undefined) { index = positions.length / 3; seen.set(key, index); positions.push(x, y, z); }
      return index;
    });
    if (new Set(corners).size === 3) indices.push(...corners);
  }
  if (!indices.length) throw new Error('The model is empty.');
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
export function boxMesh(width: number, depth: number, height: number): Mesh {
  const [x, y] = [width / 2, depth / 2];
  return { positions: new Float32Array([-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0, -x, -y, height, x, -y, height, x, y, height, -x, y, height]), indices: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) };
}
/** A shape turned around Z from [radius, height] points, bottom to top, starting and ending on the axis. */
function revolve(profile: [number, number][], sides: number): Mesh {
  const rings = profile.slice(1, -1), positions = [0, 0, profile[0]![1]], indices: number[] = [];
  for (const [radius, z] of rings) for (let i = 0; i < sides; i++) positions.push(radius * Math.cos((i / sides) * 2 * Math.PI), radius * Math.sin((i / sides) * 2 * Math.PI), z);
  positions.push(0, 0, profile.at(-1)![1]);
  const at = (ring: number, side: number) => 1 + ring * sides + (side % sides), top = positions.length / 3 - 1;
  for (let i = 0; i < sides; i++) {
    indices.push(0, at(0, i + 1), at(0, i), top, at(rings.length - 1, i), at(rings.length - 1, i + 1));
    for (let r = 0; r + 1 < rings.length; r++) indices.push(at(r, i), at(r, i + 1), at(r + 1, i + 1), at(r, i), at(r + 1, i + 1), at(r + 1, i));
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}
export const cylinderMesh = (radius: number, height: number, sides = 64): Mesh => revolve([[0, 0], [radius, 0], [radius, height], [0, height]], sides);
export const coneMesh = (radius: number, height: number, sides = 64): Mesh => revolve([[0, 0], [radius, 0], [0, height]], sides);
export const sphereMesh = (radius: number, sides = 48): Mesh => revolve(Array.from({ length: sides / 2 + 1 }, (_, i): [number, number] => [radius * Math.sin((i / (sides / 2)) * Math.PI), radius - radius * Math.cos((i / (sides / 2)) * Math.PI)]), sides);
/** Signed volume in mm³; negative means the surface is inside out. */
export function meshVolume({ positions: p, indices }: Mesh): number {
  let sum = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3];
    sum += p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return sum / 6;
}
