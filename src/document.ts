import type { StudioData, StudioProject } from './client';
import { BEDS, filamentOption, PAINT_KINDS, PART_TYPES, readMarks, writeMarks, type Matrix, type Mesh, type Paint, type PaintKind, type PresetLibrary, type Project, type Settings } from './core';
type Marks = ReadonlyMap<number, string>;
const check: (fine: unknown, message: string) => asserts fine = (fine, message) => { if (!fine) throw new Error(message); };
const size = (thing: Mesh | string) => (typeof thing === 'string' ? thing.length : thing.positions.byteLength + thing.indices.byteLength);
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
/** Its own memory, not a window on a larger piece that would then be kept and copied with it. */
const own = <T extends Float32Array | Uint32Array>(array: T): T => (array.byteLength === array.buffer.byteLength ? array : array.slice() as T);
async function hash(kind: 'mesh' | 'paint', bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  check(globalThis.crypto?.subtle, 'Naming a project\'s meshes needs a secure page.');
  return `${kind}-${[...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes), 0, 16)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
function meshBytes({ positions, indices }: Mesh): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(8 + positions.byteLength + indices.byteLength), bytes = (a: Float32Array | Uint32Array) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  out.set(bytes(Uint32Array.of(positions.length, indices.length))); out.set(bytes(positions), 8); out.set(bytes(indices), 8 + positions.byteLength);
  return out;
}
function readMesh({ positions, indices }: { positions: Float32Array; indices: Uint32Array }): Mesh {
  check(positions instanceof Float32Array && indices instanceof Uint32Array && positions.length % 3 === 0 && indices.length % 3 === 0, 'A mesh is a Float32Array of positions and a Uint32Array of indices, three of each at a time.');
  const count = positions.length / 3;
  for (let i = 0; i < positions.length; i++) if (!Number.isFinite(positions[i])) throw new Error('The model has an invalid number.');
  for (let i = 0; i < indices.length; i++) if (indices[i]! >= count) throw new Error('The model has a face with a missing corner.');
  return { positions: own(positions), indices: own(indices) };
}

/**
 * Projects as plain data for a host that keeps them itself. Meshes and painting go by name, so what
 * the host already has is not sent again. Names are kept with their data: everything in the project
 * last written or read, and the latest of what is not, since a host that undoes will name it again.
 */
export class Documents {
  private readonly names = new WeakMap<object, string>();
  /** Oldest first. Painting is kept as text, which is far smaller. */
  private readonly kept = new Map<string, Mesh | string>();
  /** `spare` is how many bytes to keep that the project no longer uses. */
  constructor(private readonly library: PresetLibrary, private readonly spare = 256e6) {}
  private keep(name: string, thing: Mesh | string): void { this.kept.delete(name); this.kept.set(name, thing); }
  private trim(used: { has(name: string): boolean }): void {
    const extra = [...this.kept].filter(([name]) => !used.has(name));
    let over = extra.reduce((sum, [, thing]) => sum + size(thing), 0) - this.spare;
    for (const [name, thing] of extra) { if (over <= 0) return; this.kept.delete(name); over -= size(thing); }
  }
  /** The name a mesh came with, or one made from what is in it. */
  private async named(kind: 'mesh' | 'paint', of: object, bytes: () => Uint8Array<ArrayBuffer>): Promise<string> {
    const name = this.names.get(of) ?? await hash(kind, bytes());
    this.names.set(of, name);
    return name;
  }
  /** Always in the same order, so a host can compare two projects as text. */
  async write(project: Project): Promise<StudioProject> {
    const used = new Map<string, Mesh | string>(), objects: StudioProject['objects'] = [];
    for (const { id, name: title, filament, settings, layerRanges, instances, parts } of project.objects) {
      const written: StudioProject['objects'][number]['parts'] = [];
      for (const { mesh, paint, ...part } of parts) {
        const name = await this.named('mesh', mesh, () => meshBytes(mesh)), painted: Partial<Record<PaintKind, string>> = {};
        used.set(name, mesh);
        for (const kind of PAINT_KINDS) {
          const marks = paint?.[kind];
          if (!marks?.size) continue;
          const held = this.kept.get(this.names.get(marks) ?? ''), text = typeof held === 'string' ? held : writeMarks(marks);
          painted[kind] = await this.named('paint', marks, () => new TextEncoder().encode(text));
          used.set(painted[kind], text);
        }
        written.push({ id: part.id, name: part.name, type: part.type, matrix: [...part.matrix], settings: part.settings, ...(part.filament === undefined ? {} : { filament: part.filament }), mesh: name, ...(Object.keys(painted).length ? { paint: painted } : {}) });
      }
      objects.push({ id, name: title, filament, settings, layerRanges: layerRanges.map(({ min, max, settings }) => ({ min, max, settings })), instances: instances.map(({ id, plate, matrix, printable }) => ({ id, plate, matrix: [...matrix], printable })), parts: written });
    }
    for (const [name, thing] of used) this.keep(name, thing);
    this.trim(used);
    const { name, printer, process, bedType, settings, filaments, plates } = project;
    return {
      name, printer, process, bedType, settings, filaments: filaments.map(({ preset, colour, settings }) => ({ preset, colour, settings })),
      plates: plates.map(({ id, name, locked, settings }) => ({ id, name, locked, settings })), objects,
    };
  }
  data(names: readonly string[]): Record<string, StudioData> {
    return Object.fromEntries(names.map((name) => { const thing = this.kept.get(name); check(thing !== undefined, `There is no data named "${name}".`); return [name, typeof thing === 'string' ? { paint: thing } : thing]; }));
  }
  /** The project to put in place of `now`, or the names there is no data for. Data sent is kept either way, so only the rest is needed the next time. */
  read(now: Project, { objects, plates, filaments, ...plain }: StudioProject, data: Record<string, StudioData> = {}): Project | string[] {
    const fresh = Object.entries(data).map(([name, value]): [string, Mesh | string] => {
      if ('paint' in value) { check(typeof value.paint === 'string', 'Painting is text.'); return [name, value.paint]; }
      const held = this.kept.get(name), mesh = readMesh(value);
      return [name, held && typeof held !== 'string' && same(held.positions, mesh.positions) && same(held.indices, mesh.indices) ? held : mesh];
    });
    const used = new Set(objects.flatMap((o) => o.parts.flatMap((part) => [part.mesh, ...Object.values(part.paint ?? {})]))), sent = new Map(fresh);
    const missing = [...used].filter((name) => !sent.has(name) && !this.kept.has(name));
    if (missing.length) { for (const [name, thing] of fresh) this.keep(name, thing); this.trim(used); return missing; }
    const find = (name: string) => sent.get(name) ?? this.kept.get(name);

    const seen = new Set<number>(), once = (id: number, ids = seen) => { check(Number.isSafeInteger(id) && id > 0 && id < 2 ** 52, 'An id is a whole number above 0.'); check(!ids.has(id), 'Two things in the project have the same id.'); ids.add(id); return id; };
    const plateIds = new Set<number>(), settings = (from: Settings, known: (key: string) => boolean): Settings => { for (const [key, value] of Object.entries(from)) { check(known(key), `Unknown setting "${key}".`); check(typeof value === 'string', `The value of "${key}" is not text.`); } return { ...from }; };
    const process = (from: Settings) => settings(from, (key) => this.library.knows(key));
    const matrix = (from: readonly number[]): Matrix => { check(from.length === 16 && from.every(Number.isFinite), 'The project has an invalid position.'); return [...from]; };
    const filament = (number: number) => { check(Number.isInteger(number) && number >= 1 && number <= 16, 'A filament number is from 1 to 16.'); return number; };
    const printer = this.library.printer(plain.printer);
    check(printer.processes.includes(plain.process), `This printer has no process "${plain.process}".`);
    check(BEDS.includes(plain.bedType), `Unknown build plate "${plain.bedType}".`);
    check(filaments.length >= 1 && filaments.length <= 16, 'A project has 1 to 16 filaments.');
    check(plates.length >= 1, 'A project needs at least one plate.');
    // Painting the project already has stays the same object, with what is known about it.
    const marks = new Map(now.objects.flatMap((o) => o.parts.flatMap((part) => PAINT_KINDS.flatMap((kind) => { const m = part.paint?.[kind], name = m && this.names.get(m); return m && name !== undefined && this.kept.get(name) === find(name) ? [[name, m] as const] : []; }))));
    const meshOf = (name: string): Mesh => { const mesh = find(name); check(typeof mesh === 'object', `"${name}" is not a mesh.`); this.names.set(mesh, name); return mesh; };
    const marksOf = (name: string, triangles: number): Marks => {
      const text = find(name), known = marks.get(name);
      check(typeof text === 'string', `"${name}" is not painting.`);
      if (known) { let last = 0; for (const at of known.keys()) last = Math.max(last, at); check(last < triangles, 'The painting does not fit its mesh.'); return known; }
      const read = readMarks(text, triangles);
      marks.set(name, read); this.names.set(read, name);
      return read;
    };
    const next: Project = {
      name: String(plain.name), printer: printer.name, process: plain.process, bedType: plain.bedType, settings: process(plain.settings),
      filaments: filaments.map(({ preset, colour, settings: own }) => {
        check(printer.filaments.includes(preset), `This printer has no filament "${preset}".`); check(/^#[0-9a-f]{6}$/i.test(colour), 'A colour is #RRGGBB.');
        return { preset, colour, settings: settings(own, (key) => !!filamentOption(this.library, key)) };
      }),
      plates: plates.map(({ id, name, locked, settings: own }) => ({ id: once(id, plateIds), name: String(name), locked: !!locked, settings: settings(own, (key) => key === 'bed_type' || key === 'print_sequence') })),
      objects: objects.map((o) => ({
        id: once(o.id), name: String(o.name), filament: filament(o.filament), settings: process(o.settings),
        layerRanges: o.layerRanges.map(({ min, max, settings: own }) => { check(Number.isFinite(min) && Number.isFinite(max), 'A height range is in millimetres.'); return { min, max, settings: process(own) }; }),
        instances: o.instances.map((i) => { check(Number.isInteger(i.plate) && plates[i.plate], `${o.name} is on a plate that is not in the project.`); return { id: once(i.id), plate: i.plate, matrix: matrix(i.matrix), printable: !!i.printable }; }),
        parts: o.parts.map((part) => {
          check(PART_TYPES.includes(part.type), `Unknown part type "${part.type}".`);
          const mesh = meshOf(part.mesh), paint: Paint = {};
          for (const [kind, name] of Object.entries(part.paint ?? {}) as [PaintKind, string][]) { check(PAINT_KINDS.includes(kind), `Unknown painting "${kind}".`); const read = marksOf(name, mesh.indices.length / 3); if (read.size) paint[kind] = read; }
          return { id: once(part.id), name: String(part.name), type: part.type, matrix: matrix(part.matrix), settings: process(part.settings), mesh, ...(part.filament === undefined ? {} : { filament: filament(part.filament) }), ...(Object.keys(paint).length ? { paint } : {}) };
        }),
      })),
    };
    for (const [name, thing] of fresh) this.keep(name, thing);
    for (const name of used) this.keep(name, this.kept.get(name)!);
    this.trim(used);
    return next;
  }
}
