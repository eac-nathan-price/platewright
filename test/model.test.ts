import { describe, expect, it } from 'vitest';
import { arrange, boxMesh, coneMesh, cylinderMesh, instanceBounds, meshVolume, readObj, readProject, readStl, readToolpath, sphereMesh, StudioSession, TRAVEL, translation, writeProject, type Mesh } from '../src/core';
import { library, object, part, project } from './support';
const engine = () => Promise.reject(new Error('not used'));
function stl(mesh: Mesh): Uint8Array {
  const out = new Uint8Array(84 + (mesh.indices.length / 3) * 50), view = new DataView(out.buffer);
  view.setUint32(80, mesh.indices.length / 3, true);
  mesh.indices.forEach((index, i) => { for (let k = 0; k < 3; k++) view.setFloat32(84 + Math.floor(i / 3) * 50 + 12 + (i % 3) * 12 + k * 4, mesh.positions[index * 3 + k]!, true); });
  return out;
}
describe('shapes and files', () => {
  it('makes closed shapes that face outwards', () => {
    expect(meshVolume(boxMesh(10, 10, 10))).toBeCloseTo(1000);
    for (const [mesh, volume] of [[cylinderMesh(10, 5), Math.PI * 500], [coneMesh(10, 6), Math.PI * 200], [sphereMesh(10), (Math.PI * 4000) / 3]] as const) expect(Math.abs(meshVolume(mesh) / volume - 1)).toBeLessThan(0.02);
  });
  it('reads binary STL and OBJ, joining shared corners', () => {
    const read = readStl(stl(boxMesh(10, 20, 30)));
    expect(read.positions).toHaveLength(24);
    expect(meshVolume(read)).toBeCloseTo(6000);
    expect(readObj(new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1/1 2/2 3/3 -1\n')).indices).toHaveLength(6);
    expect(() => readStl(new Uint8Array(10))).toThrow('empty');
  });
  it('writes a project and reads the same project back', () => {
    const plates = [1, 2].map((id) => ({ id, name: `Plate & ${id}`, locked: id === 2, settings: {} }));
    const p = project([object([part('normal_part', boxMesh(30, 30, 30)), { ...part('modifier_part', boxMesh(5, 5, 5), { wall_loops: '5' }, 7), filament: 2 }], 1, { name: 'A <b>', layerRanges: [{ min: 5, max: 9, settings: { layer_height: '0.1' } }] })], { plates, settings: { wall_loops: '4' } });
    p.filaments.push({ ...p.filaments[0]!, colour: '#c12e1f' });
    const read = readProject(library, writeProject(library, p)), [o] = read.objects;
    expect(read.notes).toEqual([]);
    expect(read.plates.map(({ name, locked }) => ({ name, locked }))).toEqual(plates.map(({ name, locked }) => ({ name, locked })));
    expect(read.setup).toMatchObject({ printer: p.printer, process: p.process, settings: { wall_loops: '4' }, filaments: [{}, { preset: p.filaments[1]!.preset }] });
    expect(o).toMatchObject({ name: 'A <b>', layerRanges: [{ min: 5, max: 9, settings: { layer_height: '0.1' } }], instances: [{ plate: 1, matrix: translation(128, 128, 0) }] });
    expect(o!.parts.map((x) => [x.type, x.filament, x.settings, x.matrix[14]])).toEqual([['normal_part', undefined, {}, 0], ['modifier_part', 2, { wall_loops: '5' }, 7]]);
  });
});
describe('arranging', () => {
  it('keeps instances apart and on the plate, adds plates, and leaves locked plates alone', () => {
    const cubes = Array.from({ length: 12 }, () => object([part('normal_part', boxMesh(80, 80, 10))]));
    const still = object([part('normal_part', boxMesh(20, 20, 20))], 1);
    const plates = [{ id: 1, name: '', locked: false, settings: {} }, { id: 2, name: '', locked: true, settings: {} }];
    const done = arrange(project([...cubes, still], { plates }), { bed: { width: 256, depth: 256 } });
    expect(done.objects.at(-1)!.instances).toEqual(still.instances);
    const placed = done.objects.slice(0, -1).map((o) => ({ plate: o.instances[0]!.plate, b: instanceBounds(o, o.instances[0]!.matrix) }));
    expect(placed.every(({ plate, b }) => plate !== 1 && b.min[0] >= 0 && b.min[1] >= 0 && b.max[0] <= 256 && b.max[1] <= 256)).toBe(true);
    placed.forEach((a, i) => placed.slice(i + 1).forEach((c) => expect(a.plate !== c.plate || a.b.max[0] + 4.9 < c.b.min[0] || c.b.max[0] + 4.9 < a.b.min[0] || a.b.max[1] + 4.9 < c.b.min[1] || c.b.max[1] + 4.9 < a.b.min[1]).toBe(true)));
    expect(() => arrange(project([object([part('normal_part', boxMesh(300, 10, 10))])]), { bed: { width: 256, depth: 256 } })).toThrow('too big');
  });
});
describe('a session', () => {
  it('undoes and redoes edits, joining one drag into one step', () => {
    const s = new StudioSession({ library, engine, printer: 'Bambu Lab X1 Carbon 0.4 nozzle' }), id = s.addMesh('cube', boxMesh(10, 10, 10));
    for (const x of [1, 2, 3]) s.editObject('Move', id, (o) => ({ ...o, instances: o.instances.map((i) => ({ ...i, matrix: translation(x, 0, 0) })) }), 'drag-1');
    expect(s.problems()).toEqual(['cube is outside the build plate.']);
    s.undo();
    expect(s.project.objects[0]!.instances[0]!.matrix[12]).toBe(128);
    s.redo();
    expect(s.project.objects[0]!.instances[0]!.matrix[12]).toBe(3);
    s.undo(); s.undo();
    expect(s.project.objects).toEqual([]);
  });
  it('changes printer and keeps the filament product', () => {
    const s = new StudioSession({ library, engine, printer: 'Bambu Lab X1 Carbon 0.4 nozzle' });
    s.edit('Filament', (p) => ({ ...p, filaments: [{ preset: 'Bambu PETG HF @BBL X1C', colour: '#ffffff', settings: {} }] }));
    s.setPrinter('Bambu Lab H2D 0.4 nozzle');
    expect(s.project.filaments[0]!.preset).toMatch(/^Bambu PETG HF @BBL H2D/);
    expect(library.printer(s.project.printer).processes).toContain(s.project.process);
  });
});
it('reads lines, arcs, layers and travel from G-code', () => {
  const t = readToolpath('M83\n; Z_HEIGHT: 0.2\n; LAYER_HEIGHT: 0.2\nG1 X10 Y0 Z.2 F600\n; FEATURE: Outer wall\n; LINE_WIDTH: 0.42\nG1 X20 E1\nG3 X10 Y10 I-10 J0 E1\nG1 E-.5\n');
  expect(t.features).toEqual(['Travel', 'Outer wall']);
  expect(t.layers).toEqual([{ z: 0.2, first: 0 }]);
  expect(t.feature[0]).toBe(TRAVEL);
  expect(t.feature.length).toBeGreaterThan(6);
  for (let i = 2; i < t.feature.length; i++) expect(Math.hypot(t.ends[i * 3]! - 10, t.ends[i * 3 + 1]!)).toBeCloseTo(10, 3);
  expect(t.filamentMm).toBeCloseTo(1.5);
});
