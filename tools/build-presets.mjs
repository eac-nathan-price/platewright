#!/usr/bin/env node
// Writes presets/ from an engine source checkout's resources folder:
//   node tools/build-presets.mjs <checkout>/resources <tag>
// index.json lists every printer variant with the process and filament presets that fit it;
// machine.json, process.json and filament.json hold the presets as deltas (`inherits` kept), and
// the core resolves them (root first, leaf wins). Only presets a printer can use are kept.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [resources, tag] = process.argv.slice(2);
if (!resources || !tag) throw new Error('usage: build-presets.mjs <resources> <tag>');
const base = join(resources, 'profiles', 'BBL');
const kinds = ['machine', 'process', 'filament'];
const raw = Object.fromEntries(kinds.map((kind) => [kind, new Map()]));
for (const kind of kinds) {
  for (const file of readdirSync(join(base, kind), { recursive: true }).sort()) {
    if (!file.endsWith('.json')) continue;
    const preset = JSON.parse(readFileSync(join(base, kind, file), 'utf8'));
    if (preset.type !== 'machine_model') raw[kind].set(preset.name, preset);
  }
}
const parents = (preset) => [].concat(preset.inherits || [], preset.include || []);
function resolve(kind, name, seen = new Set()) {
  if (seen.has(name)) throw new Error(`${kind} preset loop at ${name}`);
  const preset = raw[kind].get(name);
  if (!preset) throw new Error(`${kind} preset missing: ${name}`);
  const next = new Set(seen).add(name);
  return Object.assign({}, ...parents(preset).map((parent) => resolve(kind, parent, next)), preset);
}
const usable = (kind) => [...raw[kind]].filter(([, preset]) => preset.instantiation === 'true').map(([name]) => name);
const fits = {};
for (const kind of ['process', 'filament']) {
  for (const name of usable(kind)) {
    for (const machine of resolve(kind, name).compatible_printers ?? []) ((fits[machine] ??= { process: [], filament: [] })[kind]).push(name);
  }
}
const kept = Object.fromEntries(kinds.map((kind) => [kind, {}]));
const keep = (kind, name) => {
  if (kept[kind][name]) return;
  const preset = { ...raw[kind].get(name) };
  delete preset.compatible_printers;
  delete preset.description;
  kept[kind][name] = preset;
  for (const parent of parents(preset)) keep(kind, parent);
};
const printers = [];
for (const name of usable('machine')) {
  const machine = resolve('machine', name);
  const list = fits[name];
  if (!list?.process.length || !list.filament.length) continue;
  keep('machine', name);
  list.process.forEach((preset) => keep('process', preset));
  list.filament.forEach((preset) => keep('filament', preset));
  printers.push({
    name,
    model: machine.printer_model,
    nozzle: machine.printer_variant,
    bed: machine.printable_area,
    height: Number(machine.printable_height),
    extruders: (machine.nozzle_diameter ?? []).length,
    defaultProcess: machine.default_print_profile,
    defaultFilaments: machine.default_filament_profile ?? [],
    processes: list.process,
    filaments: list.filament,
  });
}
const out = 'presets';
mkdirSync(out, { recursive: true });
const sizes = {};
const write = (file, value) => {
  const text = JSON.stringify(value);
  sizes[file] = `${(text.length / 1e6).toFixed(2)} MB`;
  writeFileSync(join(out, file), text);
};
write('index.json', { version: 1, source: tag, printers });
for (const kind of kinds) write(`${kind}.json`, kept[kind]);
writeFileSync(join(out, 'filament_info.json'), readFileSync(join(resources, 'info', 'filament_info.json')));
console.log(JSON.stringify({ printers: printers.length, models: new Set(printers.map((p) => p.model)).size, ...Object.fromEntries(kinds.map((k) => [k, Object.keys(kept[k]).length])), sizes }, null, 1));
