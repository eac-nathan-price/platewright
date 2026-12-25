import { strFromU8, unzipSync } from 'fflate';
import { multiply } from './geometry';
import { BEDS, filamentOption } from './catalog';
import type { PresetLibrary } from './presets';
import { PAINT_KINDS, readPaint } from './paint';
import { plateOrigin } from './project-file';
import { IDENTITY, PART_TYPES, type Matrix, type Mesh, type Paint, type PaintKind, type Part, type PartType, type Project, type Settings, type StudioObject } from './types';

/** A mesh keeps its corners and faces as numbers: a node each would take gigabytes for a large model. */
interface Node { tag: string; attrs: Record<string, string>; children: Node[]; text: string; numbers?: number[]; paint?: Partial<Record<PaintKind, Map<number, string>>> }
/** What one file may hold. These are far above any real project; a file made to hang the page is over them. */
const LIMITS = { bytes: 500e6, parts: 2000, corners: 10e6, triangles: 10e6, paint: 10e6, nodes: 500e3, attributes: 64, copies: 2000, plates: 100 };
const TOO_BIG = 'This 3MF is too big to open here.', DAMAGED = 'This is not a readable 3MF file.';
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (text: string) => !text.includes('&') ? text : text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|\w{1,8});/gi, (all, name: string) => { if (name[0] !== '#') return ENTITIES[name] ?? all; const code = name[1]!.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1)); return code <= 0x10ffff ? String.fromCodePoint(code) : all; });
const number = (text: string | undefined) => (text?.trim() ? Number(text) : NaN);
/** Enough XML for these files, and usable in a worker, where DOMParser does not exist. It never goes back over what it has read, and counts what it keeps. */
function parseXml(text: string, budget: { corners: number; triangles: number; paint: number; nodes: number }): Node {
  const root: Node = { tag: '', attrs: Object.create(null), children: [], text: '' }, stack = [root];
  const spend = (what: keyof typeof budget, amount = 1) => { if ((budget[what] -= amount) < 0) throw new Error(TOO_BIG); };
  const word = /[^\s=<>"'/]+/y, gap = /\s*/y;
  const skip = (from: number) => { gap.lastIndex = from; gap.test(text); return gap.lastIndex; };
  const read = (from: number) => { word.lastIndex = from; const m = word.exec(text); if (!m) throw new Error(DAMAGED); return m[0]; };
  const past = (what: string, from: number) => { const end = text.indexOf(what, from); if (end < 0) throw new Error(DAMAGED); return end + what.length; };
  for (let at = 0; ; ) {
    const start = text.indexOf('<', at), top = stack.at(-1)!;
    if (start < 0) break;
    if (start > at && top !== root) { const between = text.slice(at, start); if (between.trim()) top.text += unescape(between); }
    if (text.startsWith('<!--', start)) { at = past('-->', start); continue; }
    if (text[start + 1] === '?' || text[start + 1] === '!') { at = past('>', start); continue; }
    if (text[start + 1] === '/') { at = past('>', start); if (stack.length > 1) stack.pop(); continue; }
    const full = read(start + 1), name = full.slice(full.indexOf(':') + 1), attrs: Record<string, string> = Object.create(null);
    at = skip(start + 1 + full.length);
    for (let count = 0; text[at] !== '>' && text[at] !== '/'; at = skip(at)) {
      if (++count > LIMITS.attributes) throw new Error(DAMAGED);
      const key = read(at);
      at = skip(at + key.length);
      if (text[at] !== '=') throw new Error(DAMAGED);
      at = skip(at + 1);
      const quote = text[at];
      if (quote !== '"' && quote !== "'") throw new Error(DAMAGED);
      const end = past(quote, at + 1);
      attrs[key] = unescape(text.slice(at + 1, end - 1));
      at = end;
    }
    const closed = text[at] === '/';
    if (closed && text[++at] !== '>') throw new Error(DAMAGED);
    at++;
    if (name === 'vertex' || name === 'triangle') {
      const numbers = (top.numbers ??= []);
      spend(name === 'vertex' ? 'corners' : 'triangles');
      if (name === 'triangle') for (const kind of PAINT_KINDS) { const painted = attrs[`paint_${kind}`]; if (painted) { spend('paint', painted.length); ((top.paint ??= {})[kind] ??= new Map()).set(numbers.length / 3, painted); } }
      numbers.push(...(name === 'vertex' ? ['x', 'y', 'z'] : ['v1', 'v2', 'v3']).map((key) => number(attrs[key])));
      if (closed) continue;
    }
    const node: Node = { tag: name, attrs, children: [], text: '' };
    if (name !== 'vertex' && name !== 'triangle') { spend('nodes'); top.children.push(node); }
    if (!closed) stack.push(node);
  }
  return root;
}
const all = (node: Node | undefined, tag: string) => node?.children.filter((child) => child.tag === tag) ?? [];
const metadata = (node: Node | undefined): Settings => Object.fromEntries(all(node, 'metadata').filter((m) => m.attrs['key']).map((m) => [m.attrs['key']!, m.attrs['value'] ?? '']));
/** A filament's number in a file, when it is one a printer can hold. */
const slot = (text: string | undefined): number | undefined => { const n = Number(text); return Number.isInteger(n) && n >= 1 && n <= 16 ? n : undefined; };
/** `scale` turns the file's unit into millimetres. */
function matrix(text: string | undefined, scale: number): Matrix {
  if (!text) return IDENTITY;
  const v = text.trim().split(/\s+/).map(Number);
  if (v.length !== 12 || !v.every(Number.isFinite)) throw new Error('The file has an invalid position.');
  return [v[0]!, v[1]!, v[2]!, 0, v[3]!, v[4]!, v[5]!, 0, v[6]!, v[7]!, v[8]!, 0, v[9]! * scale, v[10]! * scale, v[11]! * scale, 1];
}
const UNITS: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

export interface OpenedProject {
  objects: StudioObject[]; plates: Project['plates']; name: string;
  /** Whether the file says which plate each copy is on. Without `setup`, positions are still over all the plates together: see `plateOrigin`. */
  plated: boolean;
  /** Present when the file names presets this library has. */
  setup?: Pick<Project, 'printer' | 'process' | 'bedType' | 'settings' | 'filaments'>;
  /** What the file holds that was not carried over. */
  notes: string[];
}
/** Opens a 3MF: geometry from any program, plus plates and settings when it is a slicer project. */
export function readProject(library: PresetLibrary, bytes: Uint8Array): OpenedProject {
  let files: Record<string, Uint8Array>;
  let size = 0;
  try { files = unzipSync(bytes, { filter: (file) => { if (!/\.(model|config|xml)$/i.test(file.name)) return false; size += file.originalSize; if (size > LIMITS.bytes) throw new RangeError(); return true; } }); } catch (error) { throw new Error(error instanceof RangeError ? TOO_BIG : DAMAGED); }
  // One budget for the whole file, however many models it is split into.
  const { corners, triangles, paint, nodes } = LIMITS, budget = { corners, triangles, paint, nodes };
  const file = (name: string) => files[Object.keys(files).find((key) => key.toLowerCase() === name.replace(/^\//, '').toLowerCase()) ?? ''];
  const main = file('3D/3dmodel.model');
  if (!main) throw new Error('The 3MF has no model in it.');
  const documents = new Map<string, { objects: Map<string, Node>; model: Node; scale: number }>();
  const load = (path: string, data = file(path)) => {
    const known = documents.get(path);
    if (known) return known;
    const model = data && parseXml(strFromU8(data), budget).children.find((node) => node.tag === 'model');
    if (!model) throw new Error('The 3MF is missing part of its model.');
    const made = { model, scale: UNITS[model.attrs['unit'] ?? 'millimeter'] ?? 1, objects: new Map(all(all(model, 'resources')[0], 'object').map((node) => [node.attrs['id']!, node])) };
    documents.set(path, made);
    return made;
  };
  const notes = new Set<string>();
  const root = load('3D/3dmodel.model', main);
  let nextId = 1;
  const meshes = new Map<Node, { mesh: Mesh; paint?: Paint }>();
  const mesh = (node: Node, scale: number): { mesh: Mesh; paint?: Paint } => {
    const known = meshes.get(node);
    if (known) return known;
    const points = all(node, 'vertices')[0]?.numbers ?? [], faces = all(node, 'triangles')[0], corners = faces?.numbers ?? [], count = points.length / 3;
    for (const index of corners) if (!Number.isInteger(index) || index < 0 || index >= count) throw new Error('The model has a face with a missing corner.');
    const positions = Float32Array.from(points, (v) => v * scale);
    if (!positions.every(Number.isFinite)) throw new Error('The model has an invalid number.');
    const paint: Paint = {};
    for (const kind of PAINT_KINDS) {
      const marks = new Map<number, string>();
      for (const [index, text] of faces?.paint?.[kind] ?? []) try { readPaint(text); marks.set(index, text); } catch { notes.add('Some of the painting in this file is damaged and was left out.'); }
      if (marks.size) paint[kind] = marks;
    }
    const made = { mesh: { positions, indices: new Uint32Array(corners) }, ...(Object.keys(paint).length ? { paint } : {}) };
    meshes.set(node, made);
    return made;
  };
  let pieces = 0;
  const collect = (path: string, id: string, at: Matrix, depth = 0): { id: string; mesh: Mesh; paint?: Paint; matrix: Matrix }[] => {
    if (depth > 16) throw new Error('The 3MF nests its parts too deeply.');
    const { objects, scale } = load(path), node = objects.get(id);
    if (!node) throw new Error('The 3MF refers to a part it does not have.');
    const own = all(node, 'mesh')[0];
    if (++pieces > LIMITS.parts) throw new Error(TOO_BIG);
    if (own) return [{ id, ...mesh(own, scale), matrix: at }];
    return all(all(node, 'components')[0], 'component').flatMap((c) => collect(c.attrs['p:path'] ?? path, c.attrs['objectid']!, multiply(at, matrix(c.attrs['transform'], scale)), depth + 1));
  };
  const configFile = file('Metadata/model_settings.config');
  const config = configFile && parseXml(strFromU8(configFile), budget).children.find((node) => node.tag === 'config');
  const rangesFile = file('Metadata/layer_config_ranges.xml');
  const ranges = all(rangesFile && parseXml(strFromU8(rangesFile), budget).children.find((node) => node.tag === 'objects'), 'object');
  const objects = new Map<string, StudioObject>();
  const items = all(all(root.model, 'build')[0], 'item');
  /** Settings are written beside other notes about an object; only settings are kept. */
  const settings = (from: Settings): Settings => Object.fromEntries(Object.entries(from).filter(([key]) => library.knows(key) && key !== 'extruder'));
  const plates = all(config, 'plate').map((node, index) => { const m = metadata(node); return { id: index + 1, name: m['plater_name'] ?? '', locked: m['locked'] === 'true', settings: Object.fromEntries(['bed_type', 'print_sequence'].filter((key) => m[key]).map((key) => [key, m[key]!])) as Settings }; });
  const plateOf = new Map(all(config, 'plate').flatMap((node, index) => all(node, 'model_instance').map((i) => { const m = metadata(i); return [`${m['object_id']}/${m['instance_id'] ?? 0}`, index] as const; })));
  const plated = plates.length > 0;
  if (!plates.length) plates.push({ id: 1, name: '', locked: false, settings: {} });
  let setup: OpenedProject['setup'];
  const settingsFile = file('Metadata/project_settings.config');
  if (settingsFile) {
    let s: Record<string, string | string[]>;
    try { s = Object.assign(Object.create(null), JSON.parse(strFromU8(settingsFile))); } catch { throw new Error(DAMAGED); }
    const strange = new Set<string>();
    const known = (keys: string | undefined, has: (key: string) => boolean) => String(keys ?? '').split(';').filter((key) => s[key] !== undefined && /^\w+$/.test(key) && (has(key) || !strange.add(key)));
    const printer = library.printers.find((entry) => entry.name === s['printer_settings_id']);
    const filaments = [s['filament_settings_id'] ?? []].flat(), colours = [s['filament_colour'] ?? []].flat(), changed = [s['different_settings_to_system'] ?? []].flat();
    const process = String(s['print_settings_id'] ?? '');
    if (printer && printer.processes.includes(process) && filaments.length && filaments.length <= 16 && filaments.every((name) => printer.filaments.includes(name))) {
      const pick = (keys: string | undefined): Settings => Object.fromEntries(known(keys, (key) => library.knows(key)).map((key) => [key, String([s[key]!].flat()[0] ?? '')]));
      if (changed[filaments.length + 1]) notes.add('Changes to the printer preset were not carried over.');
      // A list holds one value per filament, or one per filament and nozzle type; this says whose each is.
      const whose = [s['filament_self_index'] ?? []].flat();
      const ofFilament = (index: number): Settings => Object.fromEntries(known(changed[index + 1], (key) => !!filamentOption(library, key)).map((key) => { const list = [s[key]!].flat(); return [key, list[list.length === filaments.length ? index : Math.max(0, whose.indexOf(String(index + 1)))] ?? list[0] ?? ''].map(String) as [string, string]; }));
      setup = { printer: printer.name, process, bedType: BEDS.find((bed) => bed === s['curr_bed_type']) ?? BEDS[0]!, settings: pick(changed[0]), filaments: filaments.map((preset, index) => ({ preset, colour: /^#[0-9a-f]{6}/i.exec(colours[index] ?? '')?.[0] ?? '#ffffff', settings: ofFilament(index) })) };
      if (strange.size) notes.add(`Settings this version does not have were left out: ${[...strange].join(', ')}.`);
    } else notes.add('The file uses a printer or preset that is not in the library, so its print settings were not carried over.');
  }
  const bed = setup ? library.bedSize(library.printer(setup.printer)) : undefined;
  const seen = new Map<string, number>();
  if (items.length > LIMITS.copies || plates.length > LIMITS.plates) throw new Error(TOO_BIG);
  for (const item of items) {
    const id = item.attrs['objectid']!;
    let object = objects.get(id);
    if (!object) {
      const node = all(config, 'object').find((entry) => entry.attrs['id'] === id), own = metadata(node), parts = all(node, 'part');
      object = {
        id: nextId++, name: own['name'] || root.objects.get(id)?.attrs['name'] || 'Object', filament: slot(own['extruder']) ?? 1, settings: settings(own), instances: [],
        parts: collect(item.attrs['p:path'] ?? '3D/3dmodel.model', id, IDENTITY).map((piece, index): Part => {
          const entry = parts.find((candidate) => candidate.attrs['id'] === piece.id) ?? parts[index], m = metadata(entry), type = entry?.attrs['subtype'] as PartType, filament = slot(m['extruder']);
          return { id: nextId++, name: m['name'] || `Part ${index + 1}`, type: PART_TYPES.includes(type) ? type : 'normal_part', mesh: piece.mesh, ...(piece.paint ? { paint: piece.paint } : {}), matrix: piece.matrix, settings: settings(m), ...(filament ? { filament } : {}) };
        }),
        layerRanges: all(ranges.find((entry) => Number(entry.attrs['id']) === objects.size + 1), 'range').map((range) => ({ min: Number(range.attrs['min_z']), max: Number(range.attrs['max_z']), settings: Object.fromEntries(all(range, 'option').filter((o) => o.attrs['opt_key'] !== 'extruder' || o.text !== '0').map((o) => [o.attrs['opt_key']!, o.text] as const).filter(([key]) => library.knows(key))) })).filter((range) => Number.isFinite(range.min) && Number.isFinite(range.max)),
      };
      objects.set(id, object);
    }
    const index = seen.get(id) ?? 0;
    seen.set(id, index + 1);
    const plate = plateOf.get(`${id}/${index}`) ?? 0, origin = bed ? plateOrigin(plate, plates.length, bed) : { x: 0, y: 0 }, m = [...matrix(item.attrs['transform'], root.scale)];
    m[12]! -= origin.x; m[13]! -= origin.y;
    object.instances.push({ id: nextId++, plate, matrix: m, printable: item.attrs['printable'] !== '0' });
  }
  if (!objects.size) throw new Error('The 3MF has nothing to print in it.');
  const title = all(root.model, 'metadata').find((node) => node.attrs['name'] === 'Title')?.text ?? '';
  return { objects: [...objects.values()], plates, plated, name: title, notes: [...notes], ...(setup ? { setup } : {}) };
}
