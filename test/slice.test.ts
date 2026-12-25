import { describe, expect, it } from 'vitest';
import { plateGcode, projectConflicts, readToolpath, sliceProject, translation, type Part, type Project, type StudioObject } from '../src/core';
import { box, library, object, part, project, runEngine } from './support';
const slice = (p: Project, plate?: number) => sliceProject(runEngine, library, p, plate === undefined ? {} : { plate });
const grams = async (p: Project) => (await slice(p)).plates.reduce((sum, plate) => sum + plate.grams, 0);
const cube = () => part('normal_part', box(30, 30, 30));

describe.concurrent('slicing a project in the real engine', { timeout: 120_000 }, () => {
  it('applies project settings, object settings and a modifier volume', async () => {
    const plain = await grams(project([object([cube()])]));
    expect(plain).toBeCloseTo(10.25, 0);
    const dense = { sparse_infill_density: '100%', sparse_infill_pattern: 'zig-zag' };
    const whole = await grams(project([object([cube()])], { settings: dense }));
    const own = await grams(project([object([cube()], 0, { settings: dense })]));
    const inside = await grams(project([object([cube(), part('modifier_part', box(20, 20, 20), { sparse_infill_density: '100%' }, 5)])]));
    expect(own).toBeCloseTo(whole, 1);
    expect(inside).toBeGreaterThan(plain + 5);
    expect(inside).toBeLessThan(whole - 5);
  });
  it('names settings the engine refuses, with a fix it accepts', async () => {
    const p = project([object([cube()])], { settings: { sparse_infill_density: '100%' } });
    const [conflict, ...rest] = projectConflicts(library, p);
    expect(rest).toEqual([]);
    expect(conflict!.refused).toBe(true);
    await expect(slice(p)).rejects.toThrow();
    const fixed = { ...p, settings: { ...p.settings, ...conflict!.fix } };
    expect(projectConflicts(library, fixed)).toEqual([]);
    expect(await grams(fixed)).toBeGreaterThan(0);
  });
  it('names settings the engine replaces by itself, with the values it uses', async () => {
    const p = project([object([cube()])], { settings: { spiral_mode: '1' } });
    const [conflict, ...rest] = projectConflicts(library, p);
    expect(rest).toEqual([]);
    expect(conflict!.refused).toBe(false);
    const fixed = { ...p, settings: { ...p.settings, ...conflict!.fix } };
    expect(projectConflicts(library, fixed)).toEqual([]);
    const [asked, applied] = await Promise.all([grams(p), grams(fixed)]);
    expect(applied).toBeCloseTo(asked, 2);
  });
  it('applies a layer range', async () => {
    const plain = await grams(project([object([cube()])]));
    const ranged = await grams(project([object([cube()], 0, { layerRanges: [{ min: 5, max: 20, settings: { layer_height: '0.2', sparse_infill_density: '100%' } }] })]));
    expect(ranged).toBeGreaterThan(plain + 5);
  });
  it('slices each plate with what is on it, or one plate alone', async () => {
    const plates = [1, 2, 3].map((id) => ({ id, name: '', locked: false, settings: {} }));
    const p = project([object([cube()], 0), object([part('normal_part', box(30, 30, 10))], 2), object([part('normal_part', box(30, 30, 20))], 1)], { plates });
    const all = (await slice(p)).plates;
    expect(all.map((plate) => plate.plate)).toEqual([0, 1, 2]);
    expect(all[0]!.grams).toBeGreaterThan(all[1]!.grams);
    expect(all[1]!.grams).toBeGreaterThan(all[2]!.grams);
    const one = (await slice(p, 1)).plates.filter((plate) => plate.grams > 0);
    expect(one).toHaveLength(1);
    expect(one[0]!.grams).toBeCloseTo(all[1]!.grams, 1);
  });
  it('prints two filaments on a printer with two extruders', async () => {
    const printer = library.printer('Bambu Lab H2D 0.4 nozzle');
    const preset = printer.filaments.find((name) => name.startsWith('Bambu PLA Basic'))!;
    const second = { ...part('normal_part', box(30, 30, 10), {}, 30), filament: 2 };
    const result = await slice(project([object([cube(), second])], { printer: printer.name, process: printer.defaultProcess, filaments: ['#ffffff', '#c12e1f'].map((colour) => ({ preset, colour, settings: {} })), settings: { wipe_tower_x: '165', wipe_tower_y: '250' } }));
    expect(Object.keys(result.plates[0]!.filamentGrams)).toEqual(['1', '2']);
  });
  it('returns G-code whose toolpath matches the engine totals', async () => {
    const gcode = plateGcode((await slice(project([object([cube()])]))).file, 0), path = readToolpath(gcode);
    const stated = (pattern: RegExp) => Number(pattern.exec(gcode)![1]);
    expect(path.layers).toHaveLength(stated(/total layer number: (\d+)/));
    expect(path.layers.at(-1)!.z).toBeCloseTo(30, 1);
    expect(path.features).toEqual(expect.arrayContaining(['Outer wall', 'Inner wall', 'Sparse infill']));
    expect(Math.abs(path.filamentMm / stated(/total filament length \[mm\] : ([\d.]+)/) - 1)).toBeLessThan(0.1);
  });
});

describe.concurrent('height ranges beside a prime tower', { timeout: 120_000 }, () => {
  const slot = project([]).filaments[0]!, filaments = [slot, { ...slot, colour: '#c12e1f' }], fine = (min: number, max: number, settings = {}) => [{ min, max, settings: { layer_height: '0.1', ...settings } }];
  const post = (x: number, height: number, more: Partial<StudioObject> = {}, solid: Partial<Part> = {}) => { const o = object([{ ...part('normal_part', box(20, 20, height)), ...solid }], 0, more); return { ...o, instances: o.instances.map((i) => ({ ...i, matrix: translation(x, 60, 0) })) }; };
  const tower = (p: Project) => projectConflicts(library, p).filter((c) => c.keys.includes('enable_prime_tower'));
  const said = 'The prime tower is only supported if all objects have the same variable layer height';
  it.each<[string, Project]>([
    ['one object has a range', project([post(60, 20, { layerRanges: fine(2, 8) }), post(120, 20, { filament: 2 })], { filaments })],
    ['the ranges end apart', project([post(60, 20, { layerRanges: fine(2, 8) }), post(120, 20, { filament: 2, layerRanges: fine(2, 9) })], { filaments })],
    ['the second filament is only painted', project([post(60, 20, { layerRanges: fine(2, 8) }), post(120, 20, {}, { paint: { color: new Map([[0, '8']]) } })], { filaments })],
    ['a smooth timelapse prints the tower anyway', project([post(60, 20, { layerRanges: fine(2, 8) }), post(120, 20)], { settings: { timelapse_type: '1' } })],
  ])('are refused when %s, and print without the tower', async (_, p) => {
    const [conflict, ...rest] = tower(p);
    expect(rest).toEqual([]);
    expect(conflict).toMatchObject({ refused: true, fix: { enable_prime_tower: '0' } });
    await expect(slice(p)).rejects.toThrow(said);
    const fixed = { ...p, settings: { ...p.settings, ...conflict!.fix } };
    expect(tower(fixed)).toEqual([]);
    expect(await grams(fixed)).toBeGreaterThan(0);
  });
  it.each<[string, Project]>([
    ['the objects share them', project([post(60, 20, { layerRanges: fine(2, 8) }), post(120, 30, { filament: 2, layerRanges: [...fine(5, 8), ...fine(2, 5)] })], { filaments })],
    ['one filament is used', project([post(60, 20, { layerRanges: fine(2, 8) }), post(120, 20, {}, { paint: { color: new Map([[0, '4']]) } })], { filaments })],
    ['they are above the other object', project([post(60, 20, { layerRanges: fine(12, 16) }), post(120, 10, { filament: 2 })], { filaments })],
    ['they keep the layer height', project([post(60, 20, { layerRanges: [{ min: 2, max: 8, settings: { sparse_infill_density: '50%' } }] }), post(120, 20, { filament: 2 })], { filaments })],
    ['objects print one at a time', project([post(40, 20, { layerRanges: fine(2, 8) }), { ...post(210, 20, { filament: 2 }) }], { filaments, plates: [{ id: 1, name: '', locked: false, settings: { print_sequence: 'by object' } }] })],
  ])('are fine when %s', async (_, p) => {
    expect(tower(p)).toEqual([]);
    expect(await grams(p)).toBeGreaterThan(0);
  });
  it('and so are other layer heights by object', async () => {
    const p = project([post(60, 20, { settings: { layer_height: '0.12' } }), post(120, 20, { filament: 2 })], { filaments });
    expect(tower(p)).toHaveLength(1);
    await expect(slice(p)).rejects.toThrow('same layer heights');
    expect(await grams({ ...p, settings: { enable_prime_tower: '0' } })).toBeGreaterThan(0);
  });
});

describe.concurrent('a slice that fails says why', { timeout: 120_000 }, () => {
  const placed = (x: number, y: number, name: string, more: Partial<StudioObject> = {}) => { const o = object([cube()], 0, { name, ...more }); return { ...o, instances: o.instances.map((i) => ({ ...i, matrix: translation(x, y, 0) })) }; };
  it.each<[string, Project, string]>([
    ['a setting out of range', project([object([cube()])], { settings: { layer_height: '0' } }), 'Layer height: invalid value 0'],
    ['settings that do not fit together', project([object([cube()])], { settings: { layer_height: '1' } }), 'Layer height cannot exceed nozzle diameter'],
    ['solid infill in the wrong pattern', project([object([cube()])], { settings: { sparse_infill_density: '100%' } }), "doesn't work at 100% density"],
    ['an object half off the plate', project([placed(60, 60, 'post'), placed(0, 60, 'wedge')]), 'wedge is partly outside the build plate.'],
    ['nothing on the plate', project([placed(600, 60, 'post')]), 'Plate 1 has nothing to print that is fully inside it.'],
    ['objects in the same place', project([placed(60, 60, 'post'), placed(70, 60, 'wedge')]), 'would run into'],
  ])('%s', async (_, p, message) => { await expect(slice(p)).rejects.toThrow(message); });
});
