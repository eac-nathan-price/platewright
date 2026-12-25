import { instanceBounds } from './geometry';
import { highestState, paintStates } from './paint';
import type { PresetLibrary, Value } from './presets';
import type { Project, Settings, StudioObject } from './types';

/**
 * Settings that do not work together, with the change that resolves it. The engine will not slice
 * a `refused` one; otherwise it slices as if `fix` were applied, without saying so.
 */
export interface SettingConflict { keys: string[]; message: string; fix: Settings; refused: boolean }

const first = (value: Value | undefined): string => (Array.isArray(value) ? value[0] : value) ?? '';
const amount = (value: Value | undefined): number => Number.parseFloat(first(value)) || 0;

/** Checks full process values: a resolved process preset with the project's changes laid over it. */
export function settingConflicts(library: PresetLibrary, values: Record<string, Value>): SettingConflict[] {
  const conflicts: SettingConflict[] = [];
  const solid = library.data.options['top_surface_pattern']?.choices?.map(([value]) => value) ?? [];
  const pattern = first(values['sparse_infill_pattern']);
  if (amount(values['sparse_infill_density']) >= 100 && !solid.includes(pattern)) {
    const label = library.data.options['sparse_infill_pattern']?.choices?.find(([value]) => value === pattern)?.[1] ?? pattern;
    conflicts.push({ keys: ['sparse_infill_density', 'sparse_infill_pattern'], message: `${label} infill cannot be fully solid. Use Rectilinear at 100%.`, fix: { sparse_infill_pattern: 'zig-zag' }, refused: true });
  }
  if (first(values['spiral_mode']) === '1') {
    const needed: Settings = {};
    if (amount(values['wall_loops']) !== 1) needed['wall_loops'] = '1';
    for (const key of ['sparse_infill_density', 'top_shell_layers', 'enable_support', 'enforce_support_layers']) if (amount(values[key]) > 0) needed[key] = key === 'sparse_infill_density' ? '0%' : '0';
    if (Object.keys(needed).length) conflicts.push({ keys: ['spiral_mode', ...Object.keys(needed)], message: 'Spiral vase prints one continuous wall, with no infill, top layers or supports.', fix: needed, refused: false });
  }
  return conflicts;
}

/** Painted supports are only looked at when supports are on. */
function paintedSupports(library: PresetLibrary, project: Project): SettingConflict[] {
  const on = (settings: Record<string, Value>) => first(settings['enable_support']) === '1', everywhere = on({ ...library.resolve('process', project.process), ...project.settings });
  const painted = project.objects.some((object) => !(object.settings['enable_support'] === undefined ? everywhere : on(object.settings)) && object.parts.some((part) => part.type === 'normal_part' && highestState(part.paint?.supports) > 0));
  return painted ? [{ keys: ['enable_support'], message: 'Painted supports print only with supports turned on.', fix: { enable_support: '1' }, refused: false }] : [];
}

/** Every filament the engine counts for an object, whether or not any of it is printed. */
function filamentsOf(object: StudioObject, values: Record<string, Value>): Set<number> {
  const out = new Set([object.filament]), own = { ...values, ...object.settings }, add = (settings: Record<string, Value>, keys: string[]) => { for (const key of keys) if (amount(settings[key]) > 0) out.add(amount(settings[key])); };
  const fills = ['wall_filament', 'sparse_infill_filament', 'solid_infill_filament'];
  add(own, fills);
  if (['enable_support', 'enforce_support_layers', 'raft_layers'].some((key) => amount(own[key]) > 0)) add(own, ['support_filament', 'support_interface_filament']);
  for (const range of object.layerRanges) add(range.settings, ['extruder', ...fills]);
  for (const part of object.parts) {
    if (part.type !== 'normal_part' && part.type !== 'modifier_part') continue;
    if (part.filament) out.add(part.filament);
    add(part.settings, fills);
    if (part.type === 'normal_part') for (const state of paintStates(part.paint?.color)) out.add(state);
  }
  return out;
}
/** Where a height range changes an object's layers between `from` and `to`, as text to compare. */
function changes(object: StudioObject, usual: number, from: number, to: number): string {
  const out: { min: number; max: number; height: number }[] = [];
  for (const range of [...object.layerRanges].sort((a, b) => a.min - b.min)) {
    const height = amount(range.settings['layer_height']) || usual, min = Math.max(range.min, from), max = Math.min(range.max, to), last = out.at(-1);
    if (height === usual || max - min < 1e-6) continue;
    if (last?.height === height && min - last.max < 1e-6) last.max = max; else out.push({ min, max, height });
  }
  return out.map(({ min, max, height }) => `${min.toFixed(3)} ${max.toFixed(3)} ${height}`).join(',');
}
/** The prime tower rises with the objects beside it, so they must all change layer height together, as far up as each one goes. */
function primeTower(library: PresetLibrary, project: Project): SettingConflict[] {
  const values: Record<string, Value> = { ...library.resolve('process', project.process), ...project.settings }, usual = amount(values['layer_height']), start = amount(values['initial_layer_print_height']);
  if (first(values['enable_prime_tower']) !== '1' || !project.objects.some((o) => o.layerRanges.length || o.settings['layer_height'] !== undefined)) return [];
  const uneven = project.plates.some((plate, at) => {
    if ((plate.settings['print_sequence'] ?? first(values['print_sequence'])) === 'by object') return false;
    const copies = project.objects.flatMap((object) => object.instances.filter((i) => i.plate === at && i.printable).map((i) => ({ object, height: amount(object.settings['layer_height']) || usual, top: instanceBounds(object, i.matrix).max[2] })));
    // A smooth timelapse prints the tower with one filament too.
    if (copies.length < 2 || (first(values['timelapse_type']) !== '1' && new Set(copies.flatMap(({ object }) => [...filamentsOf(object, values)])).size < 2)) return false;
    const tallest = copies.reduce((a, b) => (b.top > a.top ? b : a));
    return copies.some(({ object, height, top }) => height !== tallest.height || changes(object, height, start, top - height) !== changes(tallest.object, height, start, top - height));
  });
  return uneven ? [{ keys: ['enable_prime_tower'], message: 'The prime tower needs every object on its plate to have the same layer heights. Give them the same height ranges, or turn the prime tower off.', fix: { enable_prime_tower: '0' }, refused: true }] : [];
}

export const projectConflicts = (library: PresetLibrary, project: Project): SettingConflict[] =>
  [...settingConflicts(library, { ...library.resolve('process', project.process), ...project.settings }), ...paintedSupports(library, project), ...primeTower(library, project)];
