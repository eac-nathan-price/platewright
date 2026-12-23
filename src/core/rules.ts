import { highestState } from './paint';
import type { PresetLibrary, Value } from './presets';
import type { Project, Settings } from './types';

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

export const projectConflicts = (library: PresetLibrary, project: Project): SettingConflict[] =>
  [...settingConflicts(library, { ...library.resolve('process', project.process), ...project.settings }), ...paintedSupports(library, project)];
