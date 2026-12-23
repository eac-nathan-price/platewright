import type { PresetLibrary, Project, Settings, StudioObject, Part } from '../core';
export const PAGES = ['Quality', 'Strength', 'Speed', 'Support', 'Other'] as const;
export type Page = (typeof PAGES)[number];
export interface Row { key: string; label: string; page: Page; group: string }
const one = (value: string | string[] | undefined): string => (Array.isArray(value) ? value[0] : value) ?? '';
/** Headings within a page, in order. A setting goes under the first whose pattern fits its key. */
const GROUPS: [string, RegExp][] = [
  ['Layer height', /layer_height$|^adaptive_layer/], ['Walls', /^wall_(loops|sequence|generator|infill_order)|_wall|^wall_|ensure_vertical|only_one_wall/], ['Infill', /infill(?!.*(line_width|speed|acceleration|jerk))/],
  ['Top and bottom', /shell|surface(?!.*(line_width|speed|acceleration|jerk))/], ['Seam', /seam|scarf/], ['Line width', /line_width$/], ['Print speed', /speed$/], ['Acceleration', /acceleration$|jerk$|accel_to/],
  ['Supports', /^(enable_support|support_(type|style|threshold|on_build|critical|remove))/], ['Tree supports', /^tree_support/], ['Support details', /support|raft/], ['Brim and skirt', /brim|skirt|draft_shield/], ['Prime tower', /prime_|wipe_tower|flush/], ['Ironing', /iron/],
];
/** Shown first in their group, in this order. */
const FIRST = ['layer_height', 'initial_layer_print_height', 'wall_loops', 'sparse_infill_density', 'sparse_infill_pattern', 'top_shell_layers', 'bottom_shell_layers', 'enable_support', 'support_type', 'support_threshold_angle', 'brim_type', 'brim_width', 'seam_position', 'line_width', 'outer_wall_speed', 'inner_wall_speed', 'spiral_mode'];
const rank = (key: string) => { const at = FIRST.indexOf(key); return at < 0 ? FIRST.length : at; };
/** Many names only make sense under their heading in the engine's list; say the whole thing. */
function fullLabel(key: string, label: string): string {
  const [, kind] = /(line_width|speed|acceleration|jerk)$/.exec(key) ?? [], word = kind?.replace('_', ' ');
  return word && !label.toLowerCase().includes(word.split(' ').at(-1)!) ? `${label} ${word}` : label;
}
/** The process settings to show: every option the chosen preset has a value for. */
export function rows(library: PresetLibrary, project: Project): Row[] {
  const order = [...GROUPS.map(([name]) => name), 'More'], out: Row[] = [];
  for (const key of Object.keys(library.resolve('process', project.process))) {
    const option = library.data.options[key];
    if (!option?.label) continue;
    out.push({ key, label: fullLabel(key, option.label), page: (PAGES as readonly string[]).includes(option.category ?? '') ? (option.category as Page) : 'Other', group: GROUPS.find(([, pattern]) => pattern.test(key))?.[0] ?? 'More' });
  }
  return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || rank(a.key) - rank(b.key) || a.label.localeCompare(b.label));
}
/** What a filament preset sets, under the names the desktop shows. An empty value leaves it to the printer. */
export const FILAMENT_ROWS: [string, [string, string][]][] = [
  ['Nozzle temperature', [['nozzle_temperature_initial_layer', 'First layer'], ['nozzle_temperature', 'Other layers']]],
  ['Bed temperature', [['textured_plate_temp_initial_layer', 'Textured PEI, first layer'], ['textured_plate_temp', 'Textured PEI'], ['hot_plate_temp_initial_layer', 'High temp plate, first layer'], ['hot_plate_temp', 'High temp plate'], ['cool_plate_temp_initial_layer', 'Cool plate, first layer'], ['cool_plate_temp', 'Cool plate'], ['eng_plate_temp_initial_layer', 'Engineering plate, first layer'], ['eng_plate_temp', 'Engineering plate'], ['supertack_plate_temp_initial_layer', 'SuperTack plate, first layer'], ['supertack_plate_temp', 'SuperTack plate'], ['chamber_temperatures', 'Chamber']]],
  ['Flow', [['filament_flow_ratio', 'Flow ratio'], ['filament_max_volumetric_speed', 'Max volumetric speed'], ['filament_diameter', 'Diameter'], ['filament_density', 'Density'], ['filament_shrink', 'Shrinkage']]],
  ['Cooling', [['close_fan_the_first_x_layers', 'Layers without fan at the start'], ['fan_min_speed', 'Fan speed, lowest'], ['fan_max_speed', 'Fan speed, highest'], ['overhang_fan_speed', 'Fan speed on overhangs'], ['additional_cooling_fan_speed', 'Side fan speed'], ['slow_down_for_layer_cooling', 'Slow down small layers to cool'], ['slow_down_layer_time', 'Slow down layers shorter than'], ['slow_down_min_speed', 'Slowest speed']]],
  ['Retraction', [['filament_retraction_length', 'Length'], ['filament_retraction_speed', 'Speed'], ['filament_z_hop', 'Z hop']]],
];
export function filamentValue(library: PresetLibrary, slot: Project['filaments'][number], key: string): string { const value = slot.settings[key] ?? one(library.resolve('filament', slot.preset)[key]); return value === 'nil' ? '' : value; }
/** A setting's value where it is used, and whether that place sets it itself. */
export function valueAt(library: PresetLibrary, project: Project, key: string, object?: StudioObject, part?: Part): { value: string; own: boolean } {
  const layers: Settings[] = [part?.settings, object?.settings, project.settings].filter((s): s is Settings => !!s);
  const found = layers.find((settings) => settings[key] !== undefined);
  return { value: found?.[key] ?? one(library.resolve('process', project.process)[key]), own: found !== undefined && found === layers[0] };
}
export const duration = (seconds: number): string => { const m = Math.max(1, Math.round(seconds / 60)), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
