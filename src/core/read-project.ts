import { strFromU8, unzipSync } from 'fflate';
import { multiply } from './geometry';
import type { PresetLibrary } from './presets';
import { plateOrigin } from './project-file';
import { IDENTITY, PART_TYPES, type Matrix, type Mesh, type Part, type PartType, type Project, type Settings, type StudioObject } from './types';

interface Node { tag: string; attrs: Record<string, string>; children: Node[]; text: string }
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, name: string) => name[0] === '#' ? String.fromCodePoint(name[1]!.toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))) : ENTITIES[name] ?? all);
/** Enough XML for these files, and usable in a worker, where DOMParser does not exist. */
function parseXml(text: string): Node {
  const root: Node = { tag: '', attrs: {}, children: [], text: '' }, stack = [root];
  const token = /<(?:!--[\s\S]*?--|\?[\s\S]*?\?|![^>]*|(\/)?([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/)?)>|([^<]+)/g;
  for (const m of text.matchAll(token)) {
    const top = stack.at(-1)!;
    if (m[5]) { top.text += unescape(m[5]); continue; }
    if (!m[2]) continue;
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const node: Node = { tag: m[2].replace(/^.*:/, ''), attrs: {}, children: [], text: '' };
    for (const a of (m[3] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[a[1]!] = unescape(a[2] ?? a[3] ?? '');
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}
const all = (node: Node | undefined, tag: string) => node?.children.filter((child) => child.tag === tag) ?? [];
const metadata = (node: Node | undefined): Settings => Object.fromEntries(all(node, 'metadata').filter((m) => m.attrs['key']).map((m) => [m.attrs['key']!, m.attrs['value'] ?? '']));
function matrix(text: string | undefined): Matrix {
  if (!text) return IDENTITY;
  const v = text.trim().split(/\s+/).map(Number);
  if (v.length !== 12 || !v.every(Number.isFinite)) throw new Error('The file has an invalid position.');
  return [v[0]!, v[1]!, v[2]!, 0, v[3]!, v[4]!, v[5]!, 0, v[6]!, v[7]!, v[8]!, 0, v[9]!, v[10]!, v[11]!, 1];
}
const without = (settings: Settings, keys: string[]): Settings => Object.fromEntries(Object.entries(settings).filter(([key]) => !keys.includes(key)));
const UNITS: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };

export interface OpenedProject {
  objects: StudioObject[]; plates: Project['plates']; name: string;
  /** Present when the file names presets this library has. */
  setup?: Pick<Project, 'printer' | 'process' | 'bedType' | 'settings' | 'filaments'>;
  /** What the file holds that was not carried over. */
  notes: string[];
}
/** Opens a 3MF: geometry from any program, plus plates and settings when it is a slicer project. */
export function readProject(library: PresetLibrary, bytes: Uint8Array): OpenedProject {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: (file) => /\.(model|config|xml)$/i.test(file.name) }); } catch { throw new Error('This is not a readable 3MF file.'); }
  const file = (name: string) => files[Object.keys(files).find((key) => key.toLowerCase() === name.replace(/^\//, '').toLowerCase()) ?? ''];
  const main = file('3D/3dmodel.model');
  if (!main) throw new Error('The 3MF has no model in it.');
  const documents = new Map<string, { objects: Map<string, Node>; model: Node; scale: number }>();
  const load = (path: string, data = file(path)) => {
    const known = documents.get(path);
    if (known) return known;
    const model = data && parseXml(strFromU8(data)).children.find((node) => node.tag === 'model');
    if (!model) throw new Error('The 3MF is missing part of its model.');
    const made = { model, scale: UNITS[model.attrs['unit'] ?? 'millimeter'] ?? 1, objects: new Map(all(all(model, 'resources')[0], 'object').map((node) => [node.attrs['id']!, node])) };
    documents.set(path, made);
    return made;
  };
  const notes = new Set<string>();
  const root = load('3D/3dmodel.model', main);
  let nextId = 1;
  const mesh = (node: Node, scale: number): Mesh => {
    const vertices = all(all(node, 'vertices')[0], 'vertex'), triangles = all(all(node, 'triangles')[0], 'triangle');
    if (triangles.some((t) => t.attrs['paint_color'] || t.attrs['paint_supports'] || t.attrs['paint_seam'])) notes.add('Painted colours, supports and seams were not carried over.');
    const indices = new Uint32Array(triangles.flatMap((t) => [Number(t.attrs['v1']), Number(t.attrs['v2']), Number(t.attrs['v3'])]));
    if (indices.some((index) => index >= vertices.length)) throw new Error('The model has a face with a missing corner.');
    return { positions: new Float32Array(vertices.flatMap((v) => [Number(v.attrs['x']) * scale, Number(v.attrs['y']) * scale, Number(v.attrs['z']) * scale])), indices };
  };
  const collect = (path: string, id: string, at: Matrix, depth = 0): { id: string; mesh: Mesh; matrix: Matrix }[] => {
    if (depth > 16) throw new Error('The 3MF nests its parts too deeply.');
    const { objects, scale } = load(path), node = objects.get(id);
    if (!node) throw new Error('The 3MF refers to a part it does not have.');
    const own = all(node, 'mesh')[0];
    if (own) return [{ id, mesh: mesh(own, scale), matrix: at }];
    return all(all(node, 'components')[0], 'component').flatMap((c) => collect(c.attrs['p:path'] ?? path, c.attrs['objectid']!, multiply(at, matrix(c.attrs['transform'])), depth + 1));
  };
  const configFile = file('Metadata/model_settings.config');
  const config = configFile && parseXml(strFromU8(configFile)).children.find((node) => node.tag === 'config');
  const rangesFile = file('Metadata/layer_config_ranges.xml');
  const ranges = all(rangesFile && parseXml(strFromU8(rangesFile)).children.find((node) => node.tag === 'objects'), 'object');
  const objects = new Map<string, StudioObject>();
  const items = all(all(root.model, 'build')[0], 'item');
  const plates = all(config, 'plate').map((node, index) => { const m = metadata(node); return { id: index + 1, name: m['plater_name'] ?? '', locked: m['locked'] === 'true', settings: Object.fromEntries(['bed_type', 'print_sequence'].filter((key) => m[key]).map((key) => [key, m[key]!])) as Settings }; });
  const plateOf = new Map(all(config, 'plate').flatMap((node, index) => all(node, 'model_instance').map((i) => { const m = metadata(i); return [`${m['object_id']}/${m['instance_id'] ?? 0}`, index] as const; })));
  if (!plates.length) plates.push({ id: 1, name: '', locked: false, settings: {} });
  let setup: OpenedProject['setup'];
  const settingsFile = file('Metadata/project_settings.config');
  if (settingsFile) {
    const s = JSON.parse(strFromU8(settingsFile)) as Record<string, string | string[]>;
    const printer = library.printers.find((entry) => entry.name === s['printer_settings_id']);
    const filaments = [s['filament_settings_id'] ?? []].flat(), colours = [s['filament_colour'] ?? []].flat(), changed = [s['different_settings_to_system'] ?? []].flat();
    const process = String(s['print_settings_id'] ?? '');
    if (printer && printer.processes.includes(process) && filaments.length && filaments.every((name) => printer.filaments.includes(name))) {
      const pick = (keys: string | undefined): Settings => Object.fromEntries((keys ?? '').split(';').filter((key) => s[key] !== undefined).map((key) => [key, [s[key]!].flat()[0] ?? '']));
      if (filaments.some((_, index) => changed[index + 1])) notes.add('Changes to filament presets were not carried over.');
      setup = { printer: printer.name, process, bedType: String(s['curr_bed_type'] ?? 'Textured PEI Plate'), settings: pick(changed[0]), filaments: filaments.map((preset, index) => ({ preset, colour: (colours[index] ?? '#ffffff').slice(0, 7), settings: {} })) };
    } else notes.add('The file uses a printer or preset that is not in the library, so its print settings were not carried over.');
  }
  const bed = setup ? library.bedSize(library.printer(setup.printer)) : undefined;
  const seen = new Map<string, number>();
  for (const item of items) {
    const id = item.attrs['objectid']!;
    let object = objects.get(id);
    if (!object) {
      const node = all(config, 'object').find((entry) => entry.attrs['id'] === id), own = metadata(node), parts = all(node, 'part');
      object = {
        id: nextId++, name: own['name'] || root.objects.get(id)?.attrs['name'] || 'Object', filament: Number(own['extruder']) || 1, settings: without(own, ['name', 'extruder']), instances: [],
        parts: collect(item.attrs['p:path'] ?? '3D/3dmodel.model', id, IDENTITY).map((piece, index): Part => {
          const entry = parts.find((candidate) => candidate.attrs['id'] === piece.id) ?? parts[index], m = metadata(entry), type = entry?.attrs['subtype'] as PartType, filament = Number(m['extruder']);
          return { id: nextId++, name: m['name'] || `Part ${index + 1}`, type: PART_TYPES.includes(type) ? type : 'normal_part', mesh: piece.mesh, matrix: piece.matrix, settings: without(m, ['name', 'extruder', 'matrix', 'source_file', 'source_object_id', 'source_volume_id', 'source_offset_x', 'source_offset_y', 'source_offset_z']), ...(filament ? { filament } : {}) };
        }),
        layerRanges: all(ranges.find((entry) => Number(entry.attrs['id']) === objects.size + 1), 'range').map((range) => ({ min: Number(range.attrs['min_z']), max: Number(range.attrs['max_z']), settings: Object.fromEntries(all(range, 'option').filter((o) => o.attrs['opt_key'] !== 'extruder' || o.text !== '0').map((o) => [o.attrs['opt_key']!, o.text])) })),
      };
      objects.set(id, object);
    }
    const index = seen.get(id) ?? 0;
    seen.set(id, index + 1);
    const plate = plateOf.get(`${id}/${index}`) ?? 0, origin = bed ? plateOrigin(plate, plates.length, bed) : { x: 0, y: 0 }, m = [...matrix(item.attrs['transform'])];
    m[12]! -= origin.x; m[13]! -= origin.y;
    object.instances.push({ id: nextId++, plate, matrix: m, printable: item.attrs['printable'] !== '0' });
  }
  if (!objects.size) throw new Error('The 3MF has nothing to print in it.');
  const title = all(root.model, 'metadata').find((node) => node.attrs['name'] === 'Title')?.text ?? '';
  return { objects: [...objects.values()], plates, name: title, notes: [...notes], ...(setup ? { setup } : {}) };
}
