import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import type { StudioApi, StudioProject } from '../src/client';
import { boxMesh, corners, instanceBounds, paintedFaces, paintFill, plateOrigin, readMarks, readProject, sphereMesh, StudioSession, translation, writeMarks, writeProject, type Mesh, type Project } from '../src/core';
import { Documents } from '../src/document';
import { randomId, serve } from '../src/embed';
import { library, object, part, project, runEngine } from './support';
const open: MessagePort[] = [];
afterAll(() => open.forEach((port) => port.close()));
/** A session as the frame serves it, driven over a real message channel. */
function headless(newId: () => number = randomId) {
  const session = new StudioSession({ library, engine: runEngine, newId }), { port1, port2 } = new MessageChannel(), waiting = new Map<number, (data: { value?: never; error?: Error }) => void>();
  let last = 0;
  open.push(port1, port2);
  serve(session, port2);
  port1.onmessage = ({ data }) => { if (data.id) waiting.get(data.id)!(data); };
  const api = new Proxy({}, { get: (_, method: string) => (...args: unknown[]) => new Promise((done, fail) => { waiting.set(++last, ({ value, error }) => (error ? fail(new Error(error.message)) : done(value))); port1.postMessage({ id: last, method, args }); }) }) as StudioApi;
  return { session, api };
}
const names = (p: StudioProject) => p.objects.flatMap((o) => o.parts.flatMap((x) => [x.mesh, ...Object.values(x.paint ?? {})]));
const topFace = (mesh: Mesh) => { let best = 0; for (let t = 0; t < mesh.indices.length / 3; t++) if (corners(mesh, t).every((p) => p[2] >= corners(mesh, best)[0][2] - 1e-6)) best = t; return best; };
const at = (x: number, y: number) => [{ id: 0, plate: 0, matrix: translation(x, y, 0), printable: true }];

describe('a project as plain data', () => {
  it('comes back the same in another session, once that has the data', async () => {
    const one = headless(), two = headless();
    await one.api.clear('Bambu Lab P1S 0.4 nozzle');
    const cube = await one.api.addShape('cube', [20, 30, 40]), modifier = await one.api.addVolume(cube, 'modifier_part', 'sphere', [10, 10, 10], [0, 0, 5]);
    await one.api.set({ sparse_infill_density: '40%' }, modifier);
    await one.api.setFilament(2, { colour: '#c12e1f' });
    const solid = (await one.api.summary()).objects[0]!.parts[0]!.id;
    await one.api.paint(solid, { kind: 'color', state: 2, shape: 'fill', radius: 0, scale: 1, points: [{ face: 0, at: [0, 0, 0] }] });
    const plain = await one.api.project();
    expect(plain.objects[0]!.parts.map((p) => p.type)).toEqual(['normal_part', 'modifier_part']);
    for (const name of names(plain)) expect(name).toMatch(/^(mesh|paint)-[0-9a-f]{32}$/);
    expect(await one.api.project()).toEqual(plain);

    const before = two.session.project, all = names(plain), [first, ...rest] = all;
    expect(await two.api.load(plain)).toEqual(all);
    expect(two.session.project).toBe(before);
    // What came with a load that was short of something need not be sent again.
    expect(await two.api.load(plain, await one.api.data([first!]))).toEqual(rest);
    expect(two.session.project).toBe(before);
    expect(await two.api.load(plain, await one.api.data(rest))).toEqual([]);
    expect(await two.api.project()).toEqual(plain);
    expect(two.session.project.objects).toEqual(one.session.project.objects);
    expect(writeProject(library, two.session.project)).toEqual(writeProject(library, one.session.project));
    expect([two.session.undoLabel, two.session.redoLabel]).toEqual([undefined, undefined]);
  });
  it('names the same content the same, keeps names it was given, and answers their data', async () => {
    const { api, session } = headless();
    await api.addShape('cube', [10, 10, 10]); await api.addShape('cube', [10, 10, 10]); await api.addShape('cube', [10, 10, 11]);
    const plain = await api.project(), [a, b, c] = names(plain);
    expect([a === b, a === c]).toEqual([true, false]);
    const { [a!]: mesh } = await api.data([a!]) as Record<string, Mesh>;
    // The session's own arrays are still whole after they were sent.
    expect(session.project.objects[0]!.parts[0]!.mesh.positions).toEqual(mesh!.positions);
    const renamed = { ...plain, objects: plain.objects.slice(0, 1).map((o) => ({ ...o, parts: o.parts.map((p) => ({ ...p, mesh: 'asset 7', paint: { color: 'asset 8' } })) })) };
    expect(await api.load(renamed, { 'asset 7': mesh!, 'asset 8': { paint: '4 0-3,8' } })).toEqual([]);
    expect(await api.project()).toEqual(renamed);
    expect(await api.data(['asset 8', 'asset 7'])).toEqual({ 'asset 7': mesh, 'asset 8': { paint: '4 0-3,8' } });
    const loaded = session.project.objects[0]!.parts[0]!;
    expect([...loaded.paint!.color!.keys()]).toEqual([0, 1, 2, 3, 8]);
    // A host that undoes names what it had before, without its data.
    expect(await api.load(plain)).toEqual([]);
    expect(await api.load(renamed)).toEqual([]);
    expect(session.project.objects[0]!.parts[0]!.mesh).toBe(loaded.mesh);
    await expect(api.data(['mesh-none'])).rejects.toThrow('There is no data named "mesh-none".');
  });
  it('forgets the oldest data no project uses, past a limit, and never what one does', async () => {
    const documents = new Documents(library, 1000), box = (height: number) => project([object([part('normal_part', boxMesh(10, 10, height))])]);
    const [first] = names(await documents.write(box(1))), written = await documents.write(box(2));
    for (let height = 3; height < 9; height++) await documents.write(box(height));
    expect(() => documents.data([first!])).toThrow('no data');
    const big = await documents.write(project([object([part('normal_part', sphereMesh(10))])]));
    expect(Object.keys(documents.data(names(big)))).toEqual(names(big));
    expect(documents.read(box(1), written)).toEqual(names(written));
  });
  it('refuses what it cannot use, in plain words, and changes nothing', async () => {
    const { api, session } = headless();
    await api.addShape('cube', [10, 10, 10]);
    const plain = await api.project(), before = session.project, [name] = names(plain), mesh = (await api.data([name!]))[name!] as Mesh;
    const [o] = plain.objects, [p] = o!.parts, i = o!.instances[0]!;
    const withObject = (change: Partial<typeof o>) => ({ ...plain, objects: [{ ...o!, ...change }] }) as StudioProject, withPart = (change: Partial<typeof p>) => withObject({ parts: [{ ...p!, ...change }] } as never);
    const wrong: [StudioProject, string, Record<string, never>?][] = [
      [{ ...plain, printer: 'Nobody 1' }, 'Unknown printer'], [{ ...plain, process: 'Fast' }, 'no process "Fast"'], [{ ...plain, bedType: 'Glass' }, 'build plate "Glass"'],
      [{ ...plain, settings: { nope: '1' } }, 'Unknown setting "nope".'], [withObject({ settings: { wall_loops: 3 as never } }), 'not text'], [{ ...plain, filaments: [] }, '1 to 16'],
      [{ ...plain, filaments: [{ ...plain.filaments[0]!, preset: 'String' }] }, 'no filament "String"'], [{ ...plain, filaments: [{ ...plain.filaments[0]!, colour: 'red' }] }, '#RRGGBB'], [{ ...plain, filaments: [{ ...plain.filaments[0]!, settings: { wrong: '1' } }] }, 'Unknown setting "wrong"'],
      [{ ...plain, plates: [] }, 'at least one plate'], [withObject({ instances: [{ ...i, plate: 1 }] }), 'on a plate that is not'], [withObject({ instances: [{ ...i, matrix: [...i.matrix.slice(1), NaN] }] }), 'invalid position'], [withObject({ instances: [{ ...i, id: o!.id }] }), 'same id'], [withObject({ id: 0.5 }), 'whole number'],
      [withObject({ layerRanges: [{ min: 0, max: Infinity, settings: {} }] }), 'millimetres'], [withObject({ filament: 17 }), '1 to 16'], [withPart({ type: 'hole' as never }), 'part type "hole"'],
      [withPart({ mesh: 'x' }), 'missing corner', { x: { ...mesh, indices: Uint32Array.of(0, 1, 8) } as never }], [withPart({ mesh: 'x' }), 'invalid number', { x: { ...mesh, positions: Float32Array.of(0, NaN, 0) } as never }], [withPart({ mesh: 'x' }), 'three of each', { x: { ...mesh, indices: Uint32Array.of(0) } as never }], [withPart({ mesh: 'x' }), 'not a mesh', { x: { paint: '' } as never }],
      ...['4 12', '4 0-99999999'].map((paint): [StudioProject, string, Record<string, never>] => [withPart({ paint: { seam: 'y' } }), 'does not fit', { y: { paint } as never }]), ...['4', 'Z 1', '4 3-1', '4 1,1', '4 1,', '3 1'].map((paint): [StudioProject, string, Record<string, never>] => [withPart({ paint: { seam: 'y' } }), 'damaged', { y: { paint } as never }]),
      [withPart({ paint: { glue: name! } as never }), 'painting "glue"'], [withPart({ paint: { seam: name! } }), 'not painting'],
    ];
    for (const [next, message, data] of wrong) await expect(api.load(next, data), message).rejects.toThrow(message);
    expect(session.project).toBe(before);
    expect(await api.load(plain)).toEqual([]);
  });
  it('takes back whatever a file gave it, unknown settings aside', async () => {
    const files = unzipSync(writeProject(library, project([object([part('normal_part', boxMesh(10, 10, 10), { wall_loops: '3' })], 0, { settings: { wall_infill_order: 'inner-outer-infill' } })], { settings: { wall_loops: '4' } })));
    const edit = (name: string, change: (text: string) => string) => { files[name] = strToU8(change(strFromU8(files[name]!))); };
    edit('Metadata/model_settings.config', (text) => text.replaceAll('key="wall_loops"', 'key="source_file" value="a.stl"/><metadata key="wall_loops"'));
    edit('Metadata/project_settings.config', (text) => text.replace('"wall_loops"', '"brand_new": "1", "wall_loops"').replace(/("different_settings_to_system": \[\s*")/, '$1brand_new;').replace(/"#FFFFFF"/, '"white"').replace('Textured PEI Plate', 'Moon Plate'));
    const { api, session } = headless(), { notes } = await api.open('a.3mf', zipSync(files)), plain = await api.project();
    expect(notes).toEqual(['Settings this version does not have were left out: brand_new.']);
    expect(plain).toMatchObject({ settings: { wall_loops: '4' }, bedType: 'Textured PEI Plate', filaments: [{ colour: '#ffffff' }], objects: [{ settings: { wall_infill_order: 'inner-outer-infill' }, parts: [{ settings: { wall_loops: '3' } }] }] });
    expect(Object.keys(plain.objects[0]!.parts[0]!.settings)).toEqual(['wall_loops']);
    expect(await api.load(plain)).toEqual([]);
    expect(session.project.settings).toEqual({ wall_loops: '4' });
  });
  it('writes painting as text that reads back the same, whatever order it was painted in', () => {
    const mesh = sphereMesh(10), marks = paintFill(mesh, undefined, 5, 30, 3), text = writeMarks(marks);
    expect(text).toBe(`0C 0-${mesh.indices.length / 3 - 1}`);
    expect(writeMarks(new Map([...marks].reverse()))).toBe(text);
    expect(readMarks(text, mesh.indices.length / 3)).toEqual(new Map([...marks].sort(([a], [b]) => a - b)));
    expect(readMarks('', 0).size).toBe(0);
  });
});

describe('ids', () => {
  it('never meet: random ones are 48 bits, counted ones start above what was loaded', async () => {
    const many = Array.from({ length: 1000 }, randomId);
    expect(new Set(many).size).toBe(1000);
    expect(many.every((id) => Number.isInteger(id) && id > 0 && id < 2 ** 48) && many.some((id) => id > 2 ** 40)).toBe(true);
    const source = headless(), counted = new StudioSession({ library, engine: runEngine });
    await source.api.addShape('cone', [5, 5, 5]);
    counted.load(source.session.project);
    const ids = new Set([...source.session.project.plates, ...source.session.project.objects.flatMap((o) => [o, ...o.parts, ...o.instances])].map((x) => x.id));
    for (let i = 0; i < 20; i++) expect(ids.has(counted.newId())).toBe(false);
  });
  it('are new for the plates arranging adds', async () => {
    const { api } = headless();
    for (let i = 0; i < 2; i++) await api.addShape('cube', [200, 200, 5]);
    const [first] = (await api.project()).plates;
    await api.arrange();
    const { plates } = await api.project();
    expect(plates).toHaveLength(2);
    expect(plates[0]).toEqual(first);
    expect(Math.abs(plates[1]!.id - first!.id)).toBeGreaterThan(1);
  });
});

describe('calls for an interface of your own', () => {
  it('start over with an empty project, for this printer or another', async () => {
    const { api, session } = headless();
    await api.clear('Bambu Lab A1 mini 0.4 nozzle');
    await api.addShape('cube', [10, 10, 10]);
    await api.clear();
    expect(await api.summary()).toMatchObject({ printer: 'Bambu Lab A1 mini 0.4 nozzle', objects: [], plates: 1 });
    expect(session.undoLabel).toBeUndefined();
    await expect(api.clear('Nobody 1')).rejects.toThrow('Unknown printer');
  });
  it('list every setting with its type, and what a preset gives it', async () => {
    const { api } = headless(), { beds, process, filament } = await api.catalog(), of = (key: string) => [...process, ...filament].find((s) => s.key === key);
    expect(beds).toContain('Textured PEI Plate');
    expect(process.length).toBeGreaterThan(150);
    expect(new Set(process.map((s) => s.key)).size).toBe(process.length);
    expect(of('layer_height')).toEqual({ key: 'layer_height', label: 'Layer height', page: 'Quality', group: 'Layer height', type: 'number', unit: 'mm', min: 0 });
    expect(of('sparse_infill_density')).toMatchObject({ page: 'Strength', group: 'Infill', type: 'percent' });
    expect(of('sparse_infill_pattern')).toMatchObject({ type: 'choice', choices: expect.arrayContaining([['grid', 'Grid']]) });
    expect(of('enable_support')).toMatchObject({ page: 'Support', type: 'switch' });
    // Millimetres or a percentage: a number box would refuse half of its values.
    expect(of('small_perimeter_speed')).toMatchObject({ type: 'text' });
    expect(of('support_top_z_distance')).toMatchObject({ type: 'number', choices: expect.arrayContaining([['0', '0 (soluble)']]) });
    expect(of('filament_z_hop')).toMatchObject({ page: 'Retraction', group: 'Retraction', type: 'number' });
    const [printer] = await api.printers(), values = await api.preset('process', printer!.defaultProcess);
    expect(printer).toMatchObject({ bed: { width: expect.any(Number), depth: expect.any(Number) }, height: expect.any(Number) });
    expect(Number(values['layer_height'])).toBeGreaterThan(0);
    expect(values).not.toHaveProperty('name');
    expect(Object.values(await api.preset('filament', printer!.filaments[0]!)).every((value) => typeof value === 'string' && value !== 'nil')).toBe(true);
    await expect(api.preset('process', 'none')).rejects.toThrow('Unknown process preset');
  });
  it('add shapes in the middle of a plate, standing on it', async () => {
    const { api, session } = headless(), { bed } = (await api.printers()).find((p) => p.name === session.project.printer)!;
    for (const shape of ['cube', 'cylinder', 'sphere', 'cone'] as const) {
      const id = await api.addShape(shape, [10, 20, 30]), o = session.project.objects.find((x) => x.id === id)!, { min, max } = instanceBounds(o, o.instances[0]!.matrix);
      [bed.width / 2 - 5, bed.depth / 2 - 10, 0].forEach((v, i) => expect(min[i]).toBeCloseTo(v, 0));
      [bed.width / 2 + 5, bed.depth / 2 + 10, 30].forEach((v, i) => expect(max[i]).toBeCloseTo(v, 0));
    }
    await expect(api.addShape('cube', [10, 10, 10], 1)).rejects.toThrow('That plate');
    await expect(api.addShape('cube', [10, 0, 10])).rejects.toThrow('three lengths');
    await expect(api.addShape('torus' as never, [1, 1, 1])).rejects.toThrow('Unknown shape');
  });
  it('add text as an object, or on top of one', async () => {
    const { api, session } = headless(), alone = await api.addText('Hi', { size: 10, depth: 2 });
    expect(session.project.objects.find((o) => o.id === alone)).toMatchObject({ name: 'Hi', parts: [{ type: 'normal_part' }] });
    const cube = await api.addShape('cube', [40, 40, 10]), on = await api.addText('Hi', { size: 10, depth: 2, object: cube, type: 'negative_part' }), letters = session.project.objects.find((o) => o.id === cube)!.parts.find((p) => p.id === on)!;
    expect(letters).toMatchObject({ name: 'Hi', type: 'negative_part' });
    expect(letters.matrix[14]).toBeCloseTo(8.05, 3);
    await expect(api.addText('  ', { size: 10, depth: 2 })).rejects.toThrow('no text');
    await expect(api.addText('Hi', { size: 0, depth: 2 })).rejects.toThrow('height and a depth');
  });
  it('cut a copy in two', async () => {
    const { api, session } = headless(), cube = await api.addShape('cube', [20, 20, 20]), [instance] = session.project.objects[0]!.instances;
    expect(await api.cut(cube, instance!.id, 2, 5)).toEqual(session.project.objects.map((o) => o.id));
    expect(session.project.objects.map((o) => o.name)).toEqual(['Cube bottom', 'Cube top']);
    await expect(api.cut(cube, instance!.id, 2, NaN)).rejects.toThrow('distance');
  });
  it('paint along a stroke in one step, as wide as it prints, and answer all of it', async () => {
    const { api, session } = headless(), size = (list: Awaited<ReturnType<StudioApi['painted']>>, state: number) => { const p = list.find((x) => x.state === state)?.positions ?? new Float32Array(); let sum = 0; for (let i = 0; i < p.length; i += 9) sum += Math.abs((p[i + 3]! - p[i]!) * (p[i + 7]! - p[i + 1]!) - (p[i + 6]! - p[i]!) * (p[i + 4]! - p[i + 1]!)) / 2; return sum; };
    await api.addShape('cube', [40, 40, 40]); await api.setFilament(2, { colour: '#c12e1f' });
    const { id, mesh } = session.project.objects[0]!.parts[0]!, face = topFace(mesh), stroke = { kind: 'color', state: 2, shape: 'brush', radius: 4, scale: 2, points: [{ face, at: [-10, 0, 40] }, { face, at: [10, 0, 40] }] } as const;
    const painted = await api.paint(id, { ...stroke, points: [...stroke.points] as never });
    expect(painted.map((p) => p.state)).toEqual([2]);
    expect(size(painted, 2) / (2 * Math.PI * 4)).toBeCloseTo(1, 1);
    expect(await api.painted(id, 'color')).toEqual(painted);
    expect(await api.painted(id, 'seam')).toEqual([]);
    const over = await api.paint(id, { ...stroke, state: 1, points: [stroke.points[1]] as never });
    expect(size(over, 1)).toBeCloseTo(size(over, 2), 0);
    await api.undo();
    expect(await api.painted(id, 'color')).toEqual(painted);
    await api.undo();
    expect(await api.painted(id, 'color')).toEqual([]);
    expect(paintedFaces(mesh, undefined)).toEqual([]);
    for (const [change, message] of [[{ state: 3 }, 'no filament 3'], [{ kind: 'seam', state: 3 }, 'no 3 to paint'], [{ radius: 0 }, 'radius'], [{ points: [{ face: 12, at: [0, 0, 0] }] }, 'not on the part'], [{ points: [{ face: 0, at: [0, 0, NaN] }] }, 'not on the part'], [{ kind: 'glue' }, 'painting "glue"']] as const) await expect(api.paint(id, { ...stroke, ...change } as never), message).rejects.toThrow(message);
  });
  it('say what is wrong, whether it stops the print, and what puts it right', async () => {
    const { api, session } = headless(), cube = await api.addShape('cube', [20, 20, 20]);
    const move = (id: number, x: number) => session.editObject('Move', id, (o) => ({ ...o, instances: o.instances.map((i) => ({ ...i, matrix: translation(x, 100, 0) })) }));
    expect(await api.problems()).toEqual([]);
    await api.set({ sparse_infill_density: '100%' });
    const [problem] = await api.problems();
    expect(problem).toMatchObject({ stops: true, fix: { sparse_infill_pattern: 'zig-zag' } });
    await api.set(problem!.fix!);
    move(cube, 400);
    expect(await api.problems()).toEqual([{ message: 'Cube is outside the build plate.', stops: true, object: cube }]);
    const second = await api.addShape('cube', [20, 20, 20]);
    expect(await api.problems()).toMatchObject([{ stops: false, object: cube }]);
    move(second, 0);
    expect((await api.problems()).map((p) => p.stops)).toEqual([true, true]);
    expect((await api.summary()).problems).toEqual(['Cube is outside the build plate.', 'Cube is outside the build plate.']);
  });
  it('give the moves of a plate in the last slice, and say so when there are none', { timeout: 120_000 }, async () => {
    const { api } = headless();
    await expect(api.toolpath(0)).rejects.toThrow('Nothing has been sliced yet.');
    await api.addShape('cube', [20, 20, 5]);
    const { file } = await api.slice(0), path = await api.toolpath(0);
    expect(file.length).toBeGreaterThan(1000);
    expect(path.layers.at(-1)!.z).toBeCloseTo(5, 1);
    expect(path.starts).toHaveLength(path.feature.length * 3);
    // Handing the moves over must not empty the slice they were read from.
    expect((await api.toolpath(0)).feature).toEqual(path.feature);
    await expect(api.toolpath(1)).rejects.toThrow('Plate 2 has not been sliced.');
  });
});

describe('a project file for presets this library lacks', () => {
  const plates = [1, 2, 3].map((id) => ({ id, name: `Plate ${'ABC'[id - 1]}`, locked: id === 2, settings: {} }));
  /** The same file, as a printer nobody here knows would name it. */
  const foreign = (p: Project) => { const files = unzipSync(writeProject(library, p)), name = 'Metadata/project_settings.config'; files[name] = strToU8(strFromU8(files[name]!).replace(p.printer, 'Somebody Else 9')); return zipSync(files); };
  const cube = (x: number, y: number, plate: number) => ({ ...object([part('normal_part', boxMesh(20, 20, 20))], plate, { filament: 2 }), instances: at(x, y).map((i) => ({ ...i, plate })) });
  const objects = [cube(30, 40, 0), cube(200, 60, 1), cube(100, 220, 2)], where = (s: StudioSession) => s.project.objects.map(({ instances: [i] }) => [i!.plate, Math.round(i!.matrix[12]!), Math.round(i!.matrix[13]!)]);
  it('keeps its plates and places when they fit this printer', () => {
    const s = new StudioSession({ library, engine: runEngine, printer: 'Bambu Lab X1 Carbon 0.4 nozzle' }), bytes = foreign(project(objects, { plates, name: 'Three cubes' }));
    expect(readProject(library, bytes)).toMatchObject({ plated: true });
    expect(s.open('mine.3mf', bytes).notes).toEqual(['The file uses a printer or preset that is not in the library, so its print settings were not carried over.']);
    expect(where(s)).toEqual([[0, 30, 40], [1, 200, 60], [2, 100, 220]]);
    expect(s.project.plates.map(({ name, locked }) => [name, locked])).toEqual(plates.map(({ name, locked }) => [name, locked]));
    expect(s.project).toMatchObject({ name: 'Three cubes', printer: 'Bambu Lab X1 Carbon 0.4 nozzle', filaments: [{}, {}] });
  });
  it('arranges as before for a bed of another size, or beside other objects', () => {
    const small = new StudioSession({ library, engine: runEngine, printer: 'Bambu Lab A1 mini 0.4 nozzle' }), bytes = foreign(project(objects, { plates }));
    small.open('mine.3mf', bytes);
    expect(small.issues()).toEqual([]);
    expect(small.project.plates.map((p) => p.name)).toEqual(['']);
    const busy = new StudioSession({ library, engine: runEngine, printer: 'Bambu Lab X1 Carbon 0.4 nozzle' });
    busy.addMesh('here', boxMesh(10, 10, 10));
    busy.open('mine.3mf', bytes);
    expect(busy.project.objects).toHaveLength(4);
    expect(busy.project.plates).toHaveLength(1);
    expect(plateOrigin(1, 3, { width: 256, depth: 256 }).x).toBeGreaterThan(256);
  });
});
