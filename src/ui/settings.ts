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
/** A setting's value where it is used, and whether that place sets it itself. */
export function valueAt(library: PresetLibrary, project: Project, key: string, object?: StudioObject, part?: Part): { value: string; own: boolean } {
  const layers: Settings[] = [part?.settings, object?.settings, project.settings].filter((s): s is Settings => !!s);
  const found = layers.find((settings) => settings[key] !== undefined);
  return { value: found?.[key] ?? one(library.resolve('process', project.process)[key]), own: found !== undefined && found === layers[0] };
}
export const duration = (seconds: number): string => { const m = Math.max(1, Math.round(seconds / 60)), h = Math.floor(m / 60); return h ? `${h} h ${m % 60} min` : `${m} min`; };
