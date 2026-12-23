import { describe, expect, it } from 'vitest';
import { plateGcode, projectConflicts, readToolpath, sliceProject, type Project } from '../src/core';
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
