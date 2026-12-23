import { describe, expect, it } from 'vitest';
import { boxMesh, cutMesh, corners, filamentsUsed, meshBounds, meshVolume, multiply, paintBrush, paintedPieces, paintFill, projectConflicts, readPaint, readProject, sliceProject, sphereMesh, StudioSession, writePaint, writeProject, type Mesh, type PaintNode, type Project } from '../src/core';
import { library, object, part, project, runEngine } from './support';
const slice = (p: Project) => sliceProject(runEngine, library, p);
const area = ([a, b, c]: readonly (readonly [number, number, number])[]) => { const u = b!.map((v, i) => v - a![i]!), v = c!.map((x, i) => x - a![i]!); return Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2; };
/** Every edge is shared by exactly two faces that run it in opposite directions. */
const closed = ({ indices }: Mesh) => { const edges = new Map<string, number>(); for (let i = 0; i < indices.length; i += 3) for (let k = 0; k < 3; k++) { const a = indices[i + k]!, b = indices[i + ((k + 1) % 3)]!; edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1); } return [...edges].every(([edge, count]) => count === 1 && edges.get(edge.split('>').reverse().join('>')) === 1); };

describe('painting', () => {
  it('reads and writes the strings Bambu Studio uses', () => {
    expect([0, 1, 2, 3, 4, 17, 18].map(writePaint)).toEqual(['', '4', '8', '0C', '1C', 'EC', '0FC']);
    const split: PaintNode = { sides: 2, special: 1, children: [1, { sides: 3, special: 0, children: [0, 2, 5, 1] }, 0] };
    expect(readPaint(writePaint(split))).toEqual(split);
    for (const text of ['Z', '3', 'C', '3'.repeat(5000)]) expect(() => readPaint(text)).toThrow('damaged');
  });
  it('covers a disc with the brush, dividing the faces it crosses, and erases it again', () => {
    const cube = boxMesh(40, 40, 40), top = [...Array(12).keys()].find((t) => corners(cube, t).every((c) => c[2] === 40))!;
    const marks = paintBrush(cube, undefined, top, [0, 0, 40], 10, 2);
    let painted = 0;
    for (const [t, text] of marks) paintedPieces(readPaint(text), corners(cube, t), (state, shape) => { expect(state).toBe(2); painted += area(shape); });
    expect(marks.size).toBe(2);
    expect(painted / (Math.PI * 100)).toBeCloseTo(1, 1);
    expect(paintBrush(cube, marks, top, [0, 0, 40], 12, 0).size).toBe(0);
  });
  it('fills one face of a cube, and all of a ball', () => {
    const cube = boxMesh(40, 40, 40), ball = sphereMesh(10);
    expect(paintFill(cube, undefined, 0, 30, 1).size).toBe(2);
    expect(paintFill(ball, undefined, 0, 30, 1).size).toBe(ball.indices.length / 3);
  });
  it('prints a painted side in its own filament, and keeps it through a file the engine wrote', { timeout: 120_000 }, async () => {
    const cube = boxMesh(30, 30, 30), solid = { ...part('normal_part', cube), paint: { color: paintFill(cube, undefined, 0, 30, 2) } };
    const slot = project([]).filaments[0]!, two = [slot, { ...slot, colour: '#c12e1f' }], p = project([object([solid])], { filaments: two });
    expect(filamentsUsed(p.objects[0]!)).toBe(2);
    const { plates, file } = await slice(p);
    expect(plates[0]!.filamentGrams[2]).toBeGreaterThan(0.2);
    expect((await slice(project([object([part('normal_part', cube)])], { filaments: two }))).plates[0]!.filamentGrams[2] ?? 0).toBe(0);
    for (const bytes of [writeProject(library, p), file]) {
      const back = readProject(library, bytes);
      expect(back.notes).toEqual([]);
      expect(back.objects[0]!.parts[0]!.paint?.color?.size).toBe(2);
      expect(back.setup?.filaments).toHaveLength(2);
    }
  });
  it('blocks and adds supports where painted, and says when supports are off', { timeout: 120_000 }, async () => {
    const table = [part('normal_part', boxMesh(8, 8, 20)), part('normal_part', boxMesh(40, 40, 4), {}, 20)], top = table[1]!.mesh, under = [...Array(12).keys()].find((t) => corners(top, t).every((c) => c[2] === 0))!;
    const grams = async (state: number, settings: Record<string, string>) => { const p = project([object([table[0]!, { ...table[1]!, ...(state ? { paint: { supports: paintFill(top, undefined, under, 30, state) } } : {}) }])], { settings }); return (await slice(p)).plates[0]!.grams; };
    const [auto, blocked, manual] = await Promise.all([grams(0, { enable_support: '1' }), grams(2, { enable_support: '1' }), grams(1, { enable_support: '1', support_type: 'normal(manual)' })]);
    expect(auto).toBeGreaterThan(blocked + 0.5);
    expect(manual).toBeGreaterThan(blocked + 0.5);
    const off = project([object([{ ...table[1]!, paint: { supports: paintFill(top, undefined, under, 30, 1) } }])]);
    expect(projectConflicts(library, off).map((c) => c.fix)).toEqual([{ enable_support: '1' }]);
  });
});

describe('cutting', () => {
  function tube(outside: number, inside: number, height: number, sides = 48): Mesh {
    const positions: number[] = [], indices: number[] = [];
    for (const [r, z] of [[outside, 0], [outside, height], [inside, height], [inside, 0]] as const) for (let i = 0; i < sides; i++) positions.push(r * Math.cos((i / sides) * 2 * Math.PI), r * Math.sin((i / sides) * 2 * Math.PI), z);
    for (let ring = 0; ring < 4; ring++) for (let i = 0; i < sides; i++) { const a = ring * sides + i, b = ring * sides + ((i + 1) % sides), c = ((ring + 1) % 4) * sides + ((i + 1) % sides), d = ((ring + 1) % 4) * sides + i; indices.push(a, b, c, a, c, d); }
    return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
  }
  it.each([['across its height', [0, 0, 1], 12], ['down its middle', [1, 0, 0], 0], ['at an angle', [1, 2, 3], 40]] as const)('cuts a pipe %s into two closed halves', (_, normal, offset) => {
    const whole = tube(10, 6, 30), { above, below } = cutMesh(whole, normal, offset);
    expect(closed(whole) && closed(above!.mesh) && closed(below!.mesh)).toBe(true);
    expect(meshVolume(above!.mesh)).toBeGreaterThan(0);
    expect(meshVolume(below!.mesh)).toBeGreaterThan(0);
    expect(meshVolume(above!.mesh) + meshVolume(below!.mesh)).toBeCloseTo(meshVolume(whole), 0);
  });
  it('keeps painting where it was when a painted face is cut', () => {
    const total = (mesh: Mesh, marks: ReadonlyMap<number, string> | undefined, state: number, side = (_: readonly number[]) => true) => {
      let sum = 0;
      for (const [at, text] of marks ?? []) paintedPieces(readPaint(text), corners(mesh, at), (found, shape) => { if (found === state && side(shape.reduce((p, q) => [p[0]! + q[0]! / 3, p[1]! + q[1]! / 3, p[2]! + q[2]! / 3], [0, 0, 0]))) sum += area(shape); });
      return sum;
    };
    const mesh = boxMesh(20, 20, 20), top = [...Array(12).keys()].find((at) => corners(mesh, at).every((p) => p[2] === corners(mesh, at)[0][2] && p[2] > 5))!;
    const height = corners(mesh, top)[0][2], quarter = new Map([[top, writePaint({ sides: 3, special: 0, children: [2, 0, 0, 0] })]]);
    const stroke = paintBrush(mesh, paintBrush(mesh, undefined, top, [1, 1, height], 4, 3), top, [3, -2, height], 2, 1);
    for (const color of [quarter, stroke]) for (const size of [1, 3]) {
      const s = new StudioSession({ library, engine: runEngine }), id = s.addMesh('box', mesh);
      s.editObject('Paint', id, (o) => ({ ...o, parts: o.parts.map((x) => ({ ...x, paint: { color, supports: quarter } })), instances: o.instances.map((i) => ({ ...i, matrix: i.matrix.map((v, at) => (at === 0 || at === 5 || at === 10 ? v * size : v)) })) }));
      const copy = s.project.objects[0]!.instances[0]!, at = copy.matrix[12]! + 1.3 * size;
      s.cut(id, copy.id, 0, at);
      const [below, above] = s.project.objects.map((o) => o.parts[0]!);
      for (const state of [1, 2, 3]) {
        expect(total(below!.mesh, below!.paint?.color, state)).toBeCloseTo(total(mesh, color, state, (p) => p[0]! < 1.3), 0);
        expect(total(above!.mesh, above!.paint?.color, state)).toBeCloseTo(total(mesh, color, state, (p) => p[0]! > 1.3), 0);
      }
      expect(total(below!.mesh, below!.paint?.supports, 2) + total(above?.mesh ?? mesh, above?.paint?.supports, 2)).toBeCloseTo(total(mesh, quarter, 2), 0);
    }
  });
  it('cuts a turned object where the plate says, stands both halves on it, and undoes in one step', () => {
    const s = new StudioSession({ library, engine: runEngine }), id = s.addMesh('post', boxMesh(10, 20, 40));
    const turn = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 128, 128, 0, 1];
    s.editObject('Turn', id, (o) => ({ ...o, parts: o.parts.map((p) => ({ ...p, paint: { color: paintFill(p.mesh, undefined, 0, 30, 2) } })), instances: o.instances.map((i) => ({ ...i, matrix: turn })) }));
    const before = s.project, copy = before.objects[0]!.instances[0]!.id;
    expect(() => s.cut(id, copy, 2, 90)).toThrow('does not pass');
    s.cut(id, copy, 2, 10);
    expect(s.project.objects.map((o) => o.name)).toEqual(['post bottom', 'post top']);
    const bounds = s.project.objects.map((o) => meshBounds(o.parts[0]!.mesh, multiply(o.instances[0]!.matrix, o.parts[0]!.matrix)));
    expect(bounds.map((b) => b.min[2])).toEqual([expect.closeTo(0, 3), expect.closeTo(0, 3)]);
    expect(bounds.map((b) => b.max[2] - b.min[2])).toEqual([expect.closeTo(10, 2), expect.closeTo(30, 2)]);
    expect(bounds[1]!.min[0]).toBeGreaterThan(bounds[0]!.max[0]);
    expect(s.project.objects.map((o) => o.parts[0]!.paint?.color?.size)).toEqual([2, undefined]);
    s.undo();
    expect(s.project).toBe(before);
  });
  it('slices a half to the weight of a part that size', { timeout: 120_000 }, async () => {
    const s = new StudioSession({ library, engine: runEngine }), id = s.addMesh('cube', boxMesh(30, 30, 30));
    s.cut(id, s.project.objects[0]!.instances[0]!.id, 2, 10, 'below');
    const small = project([object([part('normal_part', boxMesh(30, 30, 10))])], { printer: s.project.printer, process: s.project.process, filaments: s.project.filaments });
    const [cut, same] = await Promise.all([slice(s.project), slice(small)]);
    expect(cut.plates[0]!.grams).toBeCloseTo(same.plates[0]!.grams, 0);
  });
});

describe('filament settings', () => {
  it('reach the engine, and come back from the file it wrote', { timeout: 120_000 }, async () => {
    const slot = project([]).filaments[0]!, settings = { filament_flow_ratio: '0.5', nozzle_temperature: '205', filament_retraction_length: '1.1' };
    const p = project([object([part('normal_part', boxMesh(30, 30, 30))])]), thin = { ...p, filaments: [{ ...slot, settings }] };
    const [full, half] = await Promise.all([slice(p), slice(thin)]);
    expect(half.plates[0]!.grams / full.plates[0]!.grams).toBeLessThan(0.8);
    expect(readProject(library, half.file).setup?.filaments[0]!.settings).toMatchObject(settings);
    expect(readProject(library, writeProject(library, thin)).setup?.filaments[0]!.settings).toEqual(settings);
  });
});
