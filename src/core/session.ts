import { arrange } from './arrange';
import { cutMesh } from './cut';
import { instanceBounds, meshBounds, multiply, seat } from './geometry';
import { readObj, readStl } from './mesh-files';
import { filamentsUsed, movePaint, withPaint } from './paint';
import { plateGcode, readToolpath, type Toolpath } from './gcode';
import type { PresetLibrary } from './presets';
import { plateOrigin } from './project-file';
import { readProject } from './read-project';
import { projectConflicts } from './rules';
import { sliceProject, type RunEngine, type SliceOutcome } from './slice';
import { translation, type Instance, type Mesh, type PaintKind, type Part, type PartType, type Project, type Settings, type StudioObject } from './types';

/** Finds the object, part or instance to change by id. */
export type Edit = (project: Project) => Project;
export interface SessionOptions {
  library: PresetLibrary; engine: RunEngine; printer?: string;
  /** Where ids come from. They count up from 1 by default, which only this session's own projects can share. */
  newId?: () => number;
}
/** `stops` when it will not slice like this. `fix` is the project settings that resolve it. */
export interface Problem { message: string; stops: boolean; fix?: Settings; object?: number }
const LIMIT = 100;

/** One open project: every edit goes through here, whichever interface is on top. */
export class StudioSession {
  private current: Project;
  private past: { label: string; project: Project }[] = [];
  private future: { label: string; project: Project }[] = [];
  private readonly listeners = new Set<() => void>();
  private slicing?: AbortController;
  private last?: SliceOutcome;
  private lastId = 0;
  private group?: string;
  readonly library: PresetLibrary;
  constructor(private readonly options: SessionOptions) { this.library = options.library; this.current = this.blank(options.printer ?? this.library.printers.find((p) => p.nozzle === '0.4')!.name); }
  get project(): Project { return this.current; }
  get undoLabel(): string | undefined { return this.past.at(-1)?.label; }
  get redoLabel(): string | undefined { return this.future.at(-1)?.label; }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  newId(): number { return this.options.newId?.() ?? ++this.lastId; }
  private blank(name: string): Project {
    const printer = this.library.printer(name);
    return { name: '', printer: name, process: printer.defaultProcess, bedType: 'Textured PEI Plate', settings: {}, objects: [], plates: [{ id: this.newId(), name: '', locked: false, settings: {} }], filaments: [{ preset: this.defaultFilament(name), colour: '#ffffff', settings: {} }] };
  }
  private defaultFilament(name: string): string { const p = this.library.printer(name); return p.defaultFilaments.find((f) => p.filaments.includes(f)) ?? p.filaments[0]!; }
  private notify(): void { for (const listener of [...this.listeners]) listener(); }
  /** `group` joins a run of edits, such as one drag, into a single undo step. */
  edit(label: string, change: Edit, group?: string): void {
    const next = change(this.current);
    if (next === this.current) return;
    if (!group || group !== this.group) { this.past.push({ label, project: this.current }); if (this.past.length > LIMIT) this.past.shift(); }
    this.group = group; this.future = []; this.current = next; this.notify();
  }
  /** Replaces the whole project with one kept elsewhere. That starts over: nothing before it can be undone. */
  load(project: Project): void {
    // Ids counted from here on must not meet one that came with it.
    for (const { id } of [...project.plates, ...project.objects.flatMap((o) => [o, ...o.parts, ...o.instances])]) this.lastId = Math.max(this.lastId, id);
    this.current = project; this.past = []; this.future = []; this.group = undefined; this.notify();
  }
  /** Starts an empty project, for the same printer unless another is named. This too starts over. */
  clear(printer = this.current.printer): void { const next = this.blank(printer); this.last = undefined; this.load(next); }
  undo(): void { const step = this.past.pop(); if (!step) return; this.future.push({ label: step.label, project: this.current }); this.current = step.project; this.group = undefined; this.notify(); }
  redo(): void { const step = this.future.pop(); if (!step) return; this.past.push({ label: step.label, project: this.current }); this.current = step.project; this.group = undefined; this.notify(); }
  editObject(label: string, id: number, change: (object: StudioObject) => StudioObject, group?: string): void { this.edit(label, (p) => ({ ...p, objects: p.objects.map((o) => (o.id === id ? change(o) : o)) }), group); }
  editPart(label: string, id: number, change: (part: Part) => Part, group?: string): void { this.edit(label, (p) => ({ ...p, objects: p.objects.map((o) => (o.parts.some((part) => part.id === id) ? { ...o, parts: o.parts.map((part) => (part.id === id ? change(part) : part)) } : o)) }), group); }
  /** Replaces one kind of a part's painting. */
  paint(part: number, kind: PaintKind, state: number, marks: ReadonlyMap<number, string>, group?: string): void { this.editPart(state ? 'Paint' : 'Erase paint', part, ({ paint, ...p }) => { const next = withPaint(paint, kind, marks); return next ? { ...p, paint: next } : p; }, group); }
  addMesh(name: string, mesh: Mesh, plate = 0): number {
    const bed = this.library.bedSize(this.library.printer(this.current.printer)), id = this.newId();
    const object: StudioObject = { id, name, filament: 1, settings: {}, layerRanges: [], parts: [{ id: this.newId(), name, type: 'normal_part', mesh: seat(mesh), matrix: translation(0, 0, 0), settings: {} }], instances: [{ id: this.newId(), plate, matrix: translation(bed.width / 2, bed.depth / 2, 0), printable: true }] };
    this.edit(`Add ${name}`, (p) => ({ ...p, objects: [...p.objects, object] }));
    return id;
  }
  /** Adds a volume to an object: a modifier, a hole, or a support blocker or enforcer. */
  addPart(object: number, type: PartType, mesh: Mesh, name: string, at: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 }): number {
    const id = this.newId();
    this.editObject(`Add ${name}`, object, (o) => ({ ...o, parts: [...o.parts, { id, name, type, mesh, matrix: translation(at.x, at.y, at.z), settings: {} }] }));
    return id;
  }
  remove(ids: readonly number[]): void {
    const gone = new Set(ids);
    this.edit('Delete', (p) => ({ ...p, objects: p.objects.filter((o) => !gone.has(o.id)).map((o) => ({ ...o, parts: o.parts.filter((x) => !gone.has(x.id)), instances: o.instances.filter((x) => !gone.has(x.id)) })).filter((o) => o.instances.length && o.parts.some((x) => x.type === 'normal_part')) }));
  }
  /** Cuts one copy of an object across X, Y or Z, at a distance from its plate's corner, into closed halves. */
  cut(object: number, instance: number, axis: 0 | 1 | 2, at: number, keep: 'both' | 'above' | 'below' = 'both'): number[] {
    const source = this.current.objects.find((o) => o.id === object), copy = source?.instances.find((i) => i.id === instance);
    if (!source || !copy) throw new Error('That object is no longer in the project.');
    const halves: Record<'above' | 'below', Part[]> = { above: [], below: [] };
    for (const { paint, ...part } of source.parts) {
      const m = multiply(copy.matrix, part.matrix);
      if (part.type !== 'normal_part') {
        const b = meshBounds(part.mesh, m);
        if (b.max[axis] > at) halves.above.push({ ...part, id: this.newId() });
        if (b.min[axis] < at) halves.below.push({ ...part, id: this.newId() });
        continue;
      }
      // As fine as a brush stroke, at the size it prints.
      const finest = 0.12 / Math.max(...[0, 4, 8].map((i) => Math.hypot(m[i]!, m[i + 1]!, m[i + 2]!)));
      const cut = cutMesh(part.mesh, [m[axis]!, m[4 + axis]!, m[8 + axis]!], at - m[12 + axis]!);
      for (const side of ['above', 'below'] as const) { const half = cut[side], painted = half && movePaint(paint, part.mesh, half, finest); if (half) halves[side].push({ ...part, id: this.newId(), mesh: half.mesh, ...(painted ? { paint: painted } : {}) }); }
    }
    if (!(['above', 'below'] as const).every((side) => halves[side].some((part) => part.type === 'normal_part'))) throw new Error('The cut does not pass through the object.');
    const whole = instanceBounds(source, copy.matrix), names = { above: ['right', 'back', 'top'][axis]!, below: ['left', 'front', 'bottom'][axis]! };
    const made = (['below', 'above'] as const).filter((side) => keep === 'both' || keep === side).map((side): StudioObject => {
      const shift = side === 'above' && keep === 'both' ? (axis === 2 ? [whole.max[0] - whole.min[0] + 5, 0] : axis === 0 ? [5, 0] : [0, 5]) : [0, 0], matrix = [...copy.matrix];
      const piece: StudioObject = { ...source, id: this.newId(), name: `${source.name} ${names[side]}`, parts: halves[side], instances: [], layerRanges: side === 'above' && axis === 2 ? source.layerRanges.filter((r) => r.max > at).map((r) => ({ ...r, min: Math.max(0, r.min - at), max: r.max - at })) : source.layerRanges };
      matrix[12]! += shift[0]!; matrix[13]! += shift[1]!; matrix[14]! -= instanceBounds(piece, copy.matrix).min[2];
      return { ...piece, instances: [{ ...copy, id: this.newId(), matrix }] };
    });
    this.edit('Cut', (p) => ({ ...p, objects: p.objects.flatMap((o) => (o.id !== object ? [o] : [...(o.instances.length > 1 ? [{ ...o, instances: o.instances.filter((i) => i.id !== instance) }] : []), ...made])) }));
    return made.map((o) => o.id);
  }
  arrange(spacing?: number): void { const bed = this.library.bedSize(this.library.printer(this.current.printer)); this.edit('Arrange', (p) => arrange(p, { bed, newId: () => this.newId(), ...(spacing === undefined ? {} : { spacing }) })); }
  /** Switches printer, keeping each filament's product where the new printer has a preset for it. */
  setPrinter(name: string): void {
    const printer = this.library.printer(name), product = (preset: string) => preset.split(' @')[0]!;
    this.edit('Change printer', (p) => ({ ...p, printer: name, process: printer.processes.find((x) => product(x) === product(p.process)) ?? printer.defaultProcess, filaments: p.filaments.map((slot) => ({ ...slot, preset: printer.filaments.includes(slot.preset) ? slot.preset : printer.filaments.find((x) => product(x) === product(slot.preset)) ?? this.defaultFilament(name) })) }));
  }
  /** Opens a model or project file. A project replaces an empty plate's setup; anything else is added. */
  open(fileName: string, bytes: Uint8Array): { notes: string[] } {
    const name = fileName.replace(/\.[^.]+$/, ''), kind = fileName.toLowerCase().split('.').pop();
    if (kind === 'stl') { this.addMesh(name, readStl(bytes)); return { notes: [] }; }
    if (kind === 'obj') { this.addMesh(name, readObj(bytes)); return { notes: [] }; }
    if (kind !== '3mf') throw new Error('Open an STL, OBJ or 3MF file.');
    const opened = readProject(this.library, bytes);
    const objects = opened.objects.map((o) => ({ ...o, id: this.newId(), parts: o.parts.map((x) => ({ ...x, id: this.newId() })), instances: o.instances.map((x) => ({ ...x, id: this.newId() })) }));
    const empty = !this.current.objects.length;
    this.edit(`Open ${name}`, (p) => {
      const filled = { ...p, objects: [...p.objects, ...objects] };
      if (empty && opened.setup) return { ...filled, ...opened.setup, name: opened.name || name, plates: opened.plates.map((plate) => ({ ...plate, id: this.newId() })) };
      const most = Math.min(16, Math.max(...objects.map(filamentsUsed)));
      const slots = [...p.filaments];
      while (slots.length < most) slots.push({ ...slots[0]!, colour: ['#ffffff', '#c12e1f', '#0a2ca5', '#f4ee2a'][slots.length % 4]! });
      const bed = this.library.bedSize(this.library.printer(p.printer));
      // A project for presets this library lacks still says which plate each copy is on. Plates lie on a grid as
      // wide as the bed, which nothing in such a file gives, so the grid is read with this printer's bed. A wrong
      // guess puts copies off their plates; only when none is, the layout is the one its maker left.
      if (empty && opened.plated) {
        const laid = objects.map((o) => ({ ...o, instances: o.instances.map((i) => { const origin = plateOrigin(i.plate, opened.plates.length, bed), matrix = [...i.matrix]; matrix[12]! -= origin.x; matrix[13]! -= origin.y; return { ...i, matrix }; }) }));
        if (laid.every((o) => o.instances.every((i) => { const { min, max } = instanceBounds(o, i.matrix); return min[0] >= 0 && min[1] >= 0 && max[0] <= bed.width && max[1] <= bed.depth; }))) return { ...p, objects: laid, filaments: slots, name: opened.name || name, plates: opened.plates.map((plate) => ({ ...plate, id: this.newId() })) };
      }
      return arrange({ ...filled, filaments: slots, name: p.name || name, objects: filled.objects.map((o) => (objects.includes(o) ? { ...o, instances: o.instances.map((i) => ({ ...i, plate: 0 })) } : o)) }, { bed, newId: () => this.newId() });
    });
    return { notes: opened.notes };
  }
  /** What stops the project from slicing, or will be changed by the engine, in plain words. */
  problems(): string[] { return this.issues().map((issue) => issue.message); }
  /** The same, with what to do about each. */
  issues(): Problem[] {
    const printer = this.library.printer(this.current.printer), { width, depth } = this.library.bedSize(printer), out = projectConflicts(this.library, this.current).map(({ message, refused, fix }): Problem => ({ message, stops: refused, fix }));
    const inside = new Set<number>(), outside: { object: StudioObject; instance: Instance; clear: boolean }[] = [];
    for (const object of this.current.objects) for (const instance of object.instances) {
      const { min, max } = instanceBounds(object, instance.matrix);
      if (min[0] < 0 || min[1] < 0 || max[0] > width || max[1] > depth || max[2] > printer.height) outside.push({ object, instance, clear: max[0] <= 0 || max[1] <= 0 || min[0] >= width || min[1] >= depth });
      else if (instance.printable) inside.add(instance.plate);
    }
    // The engine passes over a copy that is wholly off its plate, but only while another is on it.
    for (const { object, instance, clear } of outside) out.push({ message: `${object.name} is outside the build plate.`, stops: !clear || !inside.has(instance.plate), object: object.id });
    return out;
  }
  /** Slices the project as it is now. A new slice stops the one in flight. */
  async slice(plate?: number): Promise<SliceOutcome> {
    this.slicing?.abort();
    const controller = (this.slicing = new AbortController());
    return (this.last = await sliceProject(this.options.engine, this.library, this.current, { signal: controller.signal, ...(plate === undefined ? {} : { plate }) }));
  }
  /** The moves of one plate in the last slice that finished. */
  toolpath(plate: number): Toolpath { if (!this.last) throw new Error('Nothing has been sliced yet.'); return readToolpath(plateGcode(this.last.file, plate)); }
  cancel(): void { this.slicing?.abort(); }
}
