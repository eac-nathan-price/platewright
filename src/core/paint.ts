import type { Mesh, Paint, PaintKind, StudioObject } from './types';
/**
 * Painted areas, in the form project files hold them: for each painted triangle a string that says
 * how it is divided and what each piece is painted with. The layout is that of Bambu Studio's
 * TriangleSelector (AGPL-3.0). A piece is a state (0 is unpainted) or is split again.
 */
export type PaintNode = number | { sides: number; special: number; children: PaintNode[] };
type Point = readonly [number, number, number];
type Corners = readonly [Point, Point, Point];
export const PAINT_KINDS: readonly PaintKind[] = ['color', 'supports', 'seam', 'fuzzy_skin'];
/** States of painted supports and seams. For colour the state is the filament's number. */
export const ENFORCE = 1, BLOCK = 2;
const DEEPEST = 40;

export function readPaint(text: string): PaintNode {
  let at = text.length;
  const next = () => { const value = Number.parseInt(text[--at] ?? '', 16); if (Number.isNaN(value)) throw new Error('The painting in this file is damaged.'); return value; };
  const read = (depth: number): PaintNode => {
    if (depth > DEEPEST) throw new Error('The painting in this file is damaged.');
    const code = next(), sides = code & 3;
    if (!sides) {
      if (code >> 2 < 3) return code >> 2;
      let state = 3, more = next();
      while (more === 15) { state += 15; more = next(); }
      return state + more;
    }
    const children: PaintNode[] = [];
    for (let i = sides; i >= 0; i--) children[i] = read(depth + 1);
    return { sides, special: code >> 2, children };
  };
  return read(0);
}
/** Empty when nothing is painted. */
export function writePaint(node: PaintNode): string {
  if (node === 0) return '';
  const out: number[] = [];
  const write = (piece: PaintNode): void => {
    if (typeof piece === 'number') {
      if (piece < 3) { out.push(piece << 2); return; }
      out.push(12);
      let rest = piece - 3;
      for (; rest >= 15; rest -= 15) out.push(15);
      out.push(rest);
      return;
    }
    out.push((piece.special << 2) | piece.sides);
    for (let i = piece.sides; i >= 0; i--) write(piece.children[i]!);
  };
  write(node);
  return out.reverse().map((value) => value.toString(16).toUpperCase()).join('');
}
const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
function pieces({ sides, special }: { sides: number; special: number }, corners: Corners): Corners[] {
  const [a, b, c] = [0, 1, 2].map((i) => corners[(special + i) % 3]!) as [Point, Point, Point];
  if (sides === 1) { const m = middle(b, c); return [[a, b, m], [m, c, a]]; }
  if (sides === 2) { const m = middle(a, b), n = middle(a, c); return [[a, m, n], [m, b, n], [b, c, n]]; }
  const m = middle(a, b), n = middle(b, c), o = middle(c, a);
  return [[a, m, o], [m, b, n], [n, c, o], [m, n, o]];
}
/** Visits every painted piece with its corners. */
export function paintedPieces(node: PaintNode, corners: Corners, visit: (state: number, corners: Corners) => void): void {
  if (typeof node === 'number') { if (node) visit(node, corners); return; }
  pieces(node, corners).forEach((piece, i) => paintedPieces(node.children[i]!, piece, visit));
}
const HIGHEST = new WeakMap<ReadonlyMap<number, string>, number>();
export function highestState(marks: ReadonlyMap<number, string> | undefined): number {
  const known = marks && HIGHEST.get(marks);
  if (known !== undefined || !marks) return known ?? 0;
  let most = 0;
  const look = (node: PaintNode): void => { if (typeof node === 'number') most = Math.max(most, node); else node.children.forEach(look); };
  for (const text of new Set(marks.values())) look(readPaint(text));
  HIGHEST.set(marks, most);
  return most;
}
export const corners = ({ positions: p, indices }: Mesh, triangle: number): Corners => [0, 1, 2].map((i): Point => { const at = indices[triangle * 3 + i]! * 3; return [p[at]!, p[at + 1]!, p[at + 2]!]; }) as unknown as Corners;

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Point, b: Point): Point => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const along = (a: Point, d: Point, t: number): Point => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
/** Squared distance from a point to a triangle. */
function away(p: Point, [a, b, c]: Corners): number {
  const n = cross(sub(b, a), sub(c, a)), size = dot(n, n);
  if (size > 0) {
    const inside = ([[a, b], [b, c], [c, a]] as const).every(([from, to]) => dot(cross(sub(to, from), sub(p, from)), n) >= 0);
    if (inside) { const h = dot(sub(p, a), n); return (h * h) / size; }
  }
  return Math.min(...([[a, b], [b, c], [c, a]] as const).map(([from, to]) => { const d = sub(to, from), t = Math.max(0, Math.min(1, dot(sub(p, from), d) / (dot(d, d) || 1))), q = sub(p, along(from, d, t)); return dot(q, q); }));
}
function brush(node: PaintNode, at: Corners, centre: Point, radius: number, state: number, finest: number, depth = 0): PaintNode {
  if (node === state || away(centre, at) > radius * radius) return node;
  const within = (p: Point) => { const d = sub(p, centre); return dot(d, d) <= radius * radius; };
  if (at.every(within)) return state;
  const longest = Math.max(...[0, 1, 2].map((i) => { const d = sub(at[i]!, at[(i + 1) % 3]!); return dot(d, d); }));
  if (typeof node === 'number' && (longest <= finest * finest || depth >= 12)) return within(middle(middle(at[0], at[1]), at[2])) ? state : node;
  const split = typeof node === 'number' ? { sides: 3, special: 0, children: [node, node, node, node] } : node;
  const children = pieces(split, at).map((piece, i) => brush(split.children[i]!, piece, centre, radius, state, finest, depth + 1));
  return typeof children[0] === 'number' && children.every((child) => child === children[0]) ? children[0] : { ...split, children };
}

const NEIGHBOURS = new WeakMap<Mesh, Int32Array>();
/** For each side of each triangle, the triangle across it, or -1. */
function neighbours(mesh: Mesh): Int32Array {
  const known = NEIGHBOURS.get(mesh);
  if (known) return known;
  const { indices } = mesh, out = new Int32Array(indices.length).fill(-1), open = new Map<number, number>(), count = mesh.positions.length / 3;
  for (let side = 0; side < indices.length; side++) {
    const a = indices[side]!, b = indices[side % 3 === 2 ? side - 2 : side + 1]!, key = Math.min(a, b) * count + Math.max(a, b), other = open.get(key);
    if (other === undefined) { open.set(key, side); continue; }
    out[side] = Math.floor(other / 3); out[other] = Math.floor(side / 3); open.delete(key);
  }
  NEIGHBOURS.set(mesh, out);
  return out;
}
/** Spreads from a triangle to those it touches, for as long as `take` accepts them. */
function spread(mesh: Mesh, from: number, take: (triangle: number, before: number) => boolean): void {
  const across = neighbours(mesh), seen = new Set([from]), queue = [from];
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) for (let i = 0; i < 3; i++) {
    const next = across[at * 3 + i]!;
    if (next >= 0 && !seen.has(next) && take(next, at)) { seen.add(next); queue.push(next); }
  }
}
type Marks = ReadonlyMap<number, string>;
const put = (marks: Map<number, string>, triangle: number, node: PaintNode) => { const text = writePaint(node); if (text) marks.set(triangle, text); else marks.delete(triangle); };
/** Paints a ball around a point on the surface, dividing triangles its edge crosses. State 0 erases. */
export function paintBrush(mesh: Mesh, marks: Marks | undefined, triangle: number, centre: Point, radius: number, state: number): Marks {
  const out = new Map(marks), finest = Math.max(radius / 10, 0.12);
  const touch = (at: number): boolean => {
    const shape = corners(mesh, at);
    if (at !== triangle && away(centre, shape) > radius * radius) return false;
    const text = out.get(at);
    put(out, at, brush(text ? readPaint(text) : 0, shape, centre, radius, state, finest));
    return true;
  };
  touch(triangle);
  spread(mesh, triangle, touch);
  return out;
}
/** Paints a whole face: everything reached without turning more than `degrees` from one triangle to the next. */
export function paintFill(mesh: Mesh, marks: Marks | undefined, triangle: number, degrees: number, state: number): Marks {
  const out = new Map(marks), limit = Math.cos((degrees * Math.PI) / 180);
  const way = (at: number) => { const [a, b, c] = corners(mesh, at), n = cross(sub(b, a), sub(c, a)), size = Math.sqrt(dot(n, n)); return size ? along([0, 0, 0], n, 1 / size) : undefined; };
  put(out, triangle, state);
  spread(mesh, triangle, (at, before) => { const a = way(at), b = way(before); if (a && b && dot(a, b) < limit - 1e-6) return false; put(out, at, state); return true; });
  return out;
}
/** The highest filament number an object prints with, painting included. */
export const filamentsUsed = (object: StudioObject): number => Math.max(object.filament, ...object.parts.map((part) => Math.max(part.filament ?? 1, highestState(part.paint?.color))));
/** Painting carried to a mesh made from this one. A divided triangle that was itself cut loses its painting. */
export function movePaint(paint: Paint | undefined, from: readonly number[]): Paint | undefined {
  const times = new Map<number, number>();
  for (const source of from) times.set(source, (times.get(source) ?? 0) + 1);
  let out: Paint | undefined;
  for (const kind of PAINT_KINDS) {
    const marks = paint?.[kind];
    if (!marks) continue;
    const moved = new Map<number, string>();
    from.forEach((source, at) => { const text = marks.get(source); if (text && (times.get(source) === 1 || typeof readPaint(text) === 'number')) moved.set(at, text); });
    out = withPaint(out, kind, moved);
  }
  return out;
}
/** The painting with one kind replaced; undefined once nothing is painted. */
export function withPaint(paint: Paint | undefined, kind: PaintKind, marks: Marks | undefined): Paint | undefined {
  const { [kind]: _, ...rest } = paint ?? {}, out: Paint = marks?.size ? { ...rest, [kind]: marks } : rest;
  return Object.keys(out).length ? out : undefined;
}
