import type { Preset, PresetLibrary, Value } from './presets';
import type { Project, Settings } from './types';

const META = new Set(['name', 'from', 'type', 'instantiation', 'setting_id', 'description', 'compatible_printers', 'compatible_printers_condition', 'compatible_prints', 'compatible_prints_condition', 'filament_id', 'version']);
/** What a preset sets, without what it says about itself. */
export const settingsOf = (preset: Preset): Preset => Object.fromEntries(Object.entries(preset).filter(([key]) => !META.has(key)));

/** Lays edited values over a preset; an edit to a list option applies to every entry in it. */
function override(preset: Preset, edits: Settings): Preset {
  const out = { ...preset };
  for (const [key, value] of Object.entries(edits)) {
    const current = out[key];
    out[key] = Array.isArray(current) ? current.map(() => value) : value;
  }
  return out;
}

/** The project's full configuration, as the engine reads it from a project file. */
export function projectConfig(library: PresetLibrary, project: Project): Record<string, Value> {
  const machine = library.resolve('machine', project.printer);
  const process = override(library.resolve('process', project.process), project.settings);
  if (!project.filaments.length) throw new Error('A project needs at least one filament.');
  const slots = project.filaments.map((slot) => {
    const preset = library.resolve('filament', slot.preset);
    // Filament settings are lists; one the preset leaves to the printer has none to lay the edit over.
    return { ...override(preset, slot.settings), ...Object.fromEntries(Object.entries(slot.settings).filter(([key]) => preset[key] === undefined).map(([key, value]) => [key, [value]])) };
  });
  const variants = slots.map((slot) => (Array.isArray(slot['filament_extruder_variant']) ? slot['filament_extruder_variant'].length : 1));
  const filament: Preset = {};
  for (const key of new Set(slots.flatMap((slot) => Object.keys(settingsOf(slot))))) {
    const sample = slots.find((slot) => slot[key] !== undefined)?.[key];
    if (!Array.isArray(sample)) { if (sample !== undefined) filament[key] = sample; continue; }
    // `filament_x` overrides the printer's `x`; "nil" leaves the printer's value in place.
    const option = library.data.options[key];
    const overridesPrinter = key.startsWith('filament_') && !!library.data.options[key.slice('filament_'.length)];
    if (!option && !overridesPrinter && slots.some((slot) => slot[key] === undefined)) continue; // The engine does not know it.
    filament[key] = slots.flatMap((slot, index) => {
      const value = slot[key];
      if (Array.isArray(value)) return value;
      if (value !== undefined) return [value];
      const missing = overridesPrinter || option?.nullable ? 'nil' : option?.fallback;
      // As many entries as this option has in a preset that sets it: one, or one per variant.
      const perVariant = slots.some((other, at) => Array.isArray(other[key]) && other[key].length > 1 && other[key].length === variants[at]);
      if (missing !== undefined) return Array<string>(perVariant ? variants[index]! : 1).fill(missing);
      throw new Error(`Filament ${index + 1} (${project.filaments[index]!.preset}) has no value for ${key}.`);
    });
  }
  const changed = (settings: Settings) => Object.keys(settings).sort().join(';');
  return {
    ...filament, ...settingsOf(process), ...settingsOf(machine),
    name: 'project_settings', from: 'project', version: library.data.index.source.replace(/^v/, ''),
    printer_settings_id: project.printer, print_settings_id: project.process,
    filament_settings_id: project.filaments.map((slot) => slot.preset),
    filament_ids: slots.map((slot) => String(slot['filament_id'] ?? '')),
    filament_colour: project.filaments.map((slot) => slot.colour.toUpperCase()),
    filament_self_index: variants.flatMap((count, index) => Array<string>(count).fill(String(index + 1))),
    different_settings_to_system: [changed(project.settings), ...project.filaments.map((slot) => changed(slot.settings)), ''],
    curr_bed_type: project.bedType,
  };
}
