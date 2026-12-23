import earcut from 'earcut';
import type { Mesh } from './types';
type Vector = readonly [number, number, number];
/** A half and, for each of its triangles, the one it came from in the uncut mesh, or -1 on the new face. */
export interface Half { mesh: Mesh; from: number[] }
/** Cuts a closed mesh along the plane `normal · p = offset` and closes both halves. A half with nothing in it is left out. */
export function cutMesh(mesh: Mesh, normal: Vector, offset: number): { above?: Half; below?: Half } {
  const { positions: p, indices } = mesh;
  const length = Math.hypot(...normal);
  if (!length) throw new Error('The cut has no direction.');
  const n = normal.map((v) => v / length) as unknown as Vector, count = p.length / 3, height = new Float64Array(count);
  let level = offset / length;
  // A corner exactly on the plane belongs to neither side: move the plane by less than any printer can show.
  for (let tries = 0; ; tries++) {
    let touching = false;
    for (let i = 0; i < count; i++) { height[i] = n[0] * p[i * 3]! + n[1] * p[i * 3 + 1]! + n[2] * p[i * 3 + 2]! - level; if (Math.abs(height[i]!) < 1e-5) touching = true; }
    if (!touching) break;
    if (tries > 50) throw new Error('The model cannot be cut there. Move the cut a little.');
    level += 3.7e-5;
  }
  const points = Array.from(p), crossing = new Map<number, number>(), next = new Map<number, number>();
  const cross = (a: number, b: number) => {
    const [low, high] = a < b ? [a, b] : [b, a], key = low * count + high, known = crossing.get(key);
    if (known !== undefined) return known;
    const t = height[low]! / (height[low]! - height[high]!), id = points.length / 3;
    for (let i = 0; i < 3; i++) points.push(p[low * 3 + i]! + (p[high * 3 + i]! - p[low * 3 + i]!) * t);
    crossing.set(key, id);
    return id;
  };
  const halves = { above: [] as number[], below: [] as number[] }, from = { above: [] as number[], below: [] as number[] };
  const add = (side: 'above' | 'below', source: number, ...ids: number[]) => { halves[side].push(...ids); for (let i = 0; i < ids.length; i += 3) from[side].push(source); };
  for (let i = 0; i < indices.length; i += 3) {
    const t = [indices[i]!, indices[i + 1]!, indices[i + 2]!], up = t.map((v) => height[v]! > 0), ups = up.filter(Boolean).length;
    if (ups === 3 || ups === 0) { add(ups ? 'above' : 'below', i / 3, ...t); continue; }
    const at = up.indexOf(ups === 1), a = t[at]!, b = t[(at + 1) % 3]!, c = t[(at + 2) % 3]!, x = cross(a, b), y = cross(a, c);
    add(ups === 1 ? 'above' : 'below', i / 3, a, x, y);
    add(ups === 1 ? 'below' : 'above', i / 3, x, b, c, x, c, y);
    // The upper half's edge runs x to y or back; follow it so that its left is material, seen from above.
    const [start, end] = ups === 1 ? [x, y] : [y, x];
    if (next.has(start)) throw new Error('The model is not closed where the cut passes.');
    next.set(start, end);
  }
  if (!halves.above.length || !halves.below.length) { const side = halves.above.length ? 'above' : 'below'; return { [side]: { mesh, from: from[side] } }; }
  const u: Vector = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], d = u[0] * n[0] + u[1] * n[1] + u[2] * n[2];
  let ex = [u[0] - n[0] * d, u[1] - n[1] * d, u[2] - n[2] * d]; const size = Math.hypot(...ex); ex = ex.map((v) => v / size);
  const ey = [n[1] * ex[2]! - n[2] * ex[1]!, n[2] * ex[0]! - n[0] * ex[2]!, n[0] * ex[1]! - n[1] * ex[0]!];
  const flat = (id: number): [number, number] => [0, 1].map((axis) => { const e = axis ? ey : ex; return points[id * 3]! * e[0]! + points[id * 3 + 1]! * e[1]! + points[id * 3 + 2]! * e[2]!; }) as [number, number];
  const loops: { ids: number[]; shape: [number, number][]; area: number }[] = [];
  while (next.size) {
    const start = next.keys().next().value!, ids: number[] = [];
    for (let at = start; ; ) { const to = next.get(at); if (to === undefined) throw new Error('The model is not closed where the cut passes.'); next.delete(at); ids.push(at); if (to === start) break; at = to; }
    const shape = ids.map(flat), area = shape.reduce((sum, [x, y], i) => { const [a, b] = shape[(i + 1) % shape.length]!; return sum + x * b - a * y; }, 0) / 2;
    loops.push({ ids, shape, area });
  }
  const inside = ([x, y]: [number, number], shape: [number, number][]) => shape.reduce((odd, [ax, ay], i) => { const [bx, by] = shape[(i + 1) % shape.length]!; return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax ? !odd : odd; }, false);
  const outer = loops.filter((loop) => loop.area > 0).sort((a, b) => a.area - b.area), holes = new Map(outer.map((loop) => [loop, [] as typeof loops]));
  for (const hole of loops.filter((loop) => loop.area < 0)) { const owner = outer.find((loop) => loop.area > -hole.area && inside(hole.shape[0]!, loop.shape)); if (!owner) throw new Error('The model is not closed where the cut passes.'); holes.get(owner)!.push(hole); }
  for (const loop of outer) {
    const rings = [loop, ...holes.get(loop)!], ids = rings.flatMap((ring) => ring.ids), starts: number[] = []; let total = 0;
    for (const ring of rings.slice(0, -1)) { total += ring.ids.length; starts.push(total); }
    const cap = earcut(rings.flatMap((ring) => ring.shape.flat()), starts);
    for (let i = 0; i < cap.length; i += 3) {
      const [a, b, c] = [cap[i]!, cap[i + 1]!, cap[i + 2]!].map((at) => ids[at]!) as [number, number, number], [ax, ay] = flat(a), [bx, by] = flat(b), [cx, cy] = flat(c);
      const [first, second] = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0 ? [b, c] : [c, b];
      add('below', -1, a, first, second); add('above', -1, a, second, first);
    }
  }
  const pack = (list: number[]): Mesh => { const ids = new Map<number, number>(), out: number[] = []; const packed = list.map((id) => { let to = ids.get(id); if (to === undefined) { to = ids.size; ids.set(id, to); out.push(points[id * 3]!, points[id * 3 + 1]!, points[id * 3 + 2]!); } return to; }); return { positions: new Float32Array(out), indices: new Uint32Array(packed) }; };
  return { above: { mesh: pack(halves.above), from: from.above }, below: { mesh: pack(halves.below), from: from.below } };
}
