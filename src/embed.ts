import type { StudioCalls, StudioEvents, StudioPainted, StudioPaintKind, StudioPartType, StudioShape, StudioSummary, StudioToolpath } from './client';
import { boxMesh, catalog, coneMesh, cylinderMesh, paintedFaces, paintFill, paintStroke, PAINT_KINDS, PART_TYPES, settingsOf, sphereMesh, StudioSession, writeProject, type Mesh, type Part, type Settings } from './core';
import { Documents } from './document';
import { canSlice } from './engine/browser';
/** Lets the page that framed the studio drive it. Only the parent page, from this origin, is answered. */
export function awaitParent(): Promise<MessagePort> {
  return new Promise((resolve) => {
    const listen = (event: MessageEvent) => {
      if (event.source !== parent || event.origin !== location.origin || event.data?.type !== 'thin-slice:connect' || !event.ports[0]) return;
      removeEventListener('message', listen);
      resolve(event.ports[0]);
    };
    addEventListener('message', listen);
  });
}
/** Ids of 48 random bits: projects made on different computers can be joined without two things sharing one. */
export function randomId(): number { const [high, low] = crypto.getRandomValues(new Uint32Array(2)); return (high! & 0xffff) * 2 ** 32 + low! || 1; }
const GONE = 'That object is no longer in the project.';
const check: (fine: unknown, message: string) => asserts fine = (fine, message) => { if (!fine) throw new Error(message); };
const finite = (...values: number[]) => values.every(Number.isFinite);
/** Arrays made for one answer are handed over instead of copied. Every other answer may hold the session's own, which must stay. */
const HANDED: { [K in keyof StudioCalls]?: (value: ReturnType<StudioCalls[K]>) => ArrayBufferLike[] } = {
  save: (file) => [file.buffer], paint: (painted) => painted.map((p) => p.positions.buffer), painted: (painted) => painted.map((p) => p.positions.buffer),
  toolpath: ({ starts, ends, feature, filament, width, height, speed }: StudioToolpath) => [starts, ends, feature, filament, width, height, speed].map((list) => list.buffer),
};
export function serve(session: StudioSession, port: MessagePort): <K extends keyof StudioEvents>(event: K, value: StudioEvents[K]) => void {
  const send = <K extends keyof StudioEvents>(event: K, value: StudioEvents[K]) => port.postMessage({ event, value });
  const summary = (): StudioSummary => { const p = session.project; return { name: p.name, printer: p.printer, process: p.process, settings: p.settings, plates: p.plates.length, printing: p.plates.flatMap((_, at) => (p.objects.some((o) => o.instances.some((i) => i.plate === at && i.printable)) ? [at] : [])), problems: session.problems(), canSlice: canSlice(), filaments: p.filaments.map(({ preset, colour }) => ({ preset, colour })), objects: p.objects.map((o) => ({ id: o.id, name: o.name, copies: o.instances.filter((i) => i.printable).length, settings: o.settings, parts: o.parts.map((x) => ({ id: x.id, name: x.name, type: x.type, settings: x.settings })) })) }; };
  const merge = (now: Settings, change: Record<string, string | null>): Settings => { const next = { ...now }; for (const [key, value] of Object.entries(change)) { if (!session.library.data.options[key]) throw new Error(`Unknown setting "${key}".`); if (value === null) delete next[key]; else next[key] = String(value); } return next; };
  const shapes: Record<StudioShape, () => Mesh> = { cube: () => boxMesh(1, 1, 1), cylinder: () => cylinderMesh(0.5, 1), sphere: () => sphereMesh(0.5), cone: () => coneMesh(0.5, 1) };
  const solid = (shape: StudioShape, size: readonly number[]): Mesh => {
    check(Object.hasOwn(shapes, shape), `Unknown shape "${shape}".`); check(size.length === 3 && finite(...size) && size.every((v) => v > 0), 'A size is three lengths in millimetres.');
    const mesh = shapes[shape](); return { indices: mesh.indices, positions: mesh.positions.map((v, i) => v * size[i % 3]!) };
  };
  const partType = (type: StudioPartType) => check(PART_TYPES.includes(type), `Unknown part type "${type}".`);
  const partOf = (id: number): Part => { const part = session.project.objects.flatMap((o) => o.parts).find((x) => x.id === id); check(part, GONE); return part; };
  const painting = (part: Part, kind: StudioPaintKind): StudioPainted => { check(PAINT_KINDS.includes(kind), `Unknown painting "${kind}".`); return paintedFaces(part.mesh, part.paint?.[kind]); };
  const documents = new Documents(session.library);
  const calls: { [K in keyof StudioCalls]: (...args: Parameters<StudioCalls[K]>) => ReturnType<StudioCalls[K]> | Promise<ReturnType<StudioCalls[K]>> } = {
    summary, printers: () => session.library.printers.map((p) => { const { name, model, nozzle, processes, filaments, defaultProcess, height } = p; return { name, model, nozzle, processes, filaments, defaultProcess, bed: session.library.bedSize(p), height }; }),
    catalog: () => catalog(session.library),
    preset: (kind, name) => { check(kind === 'process' || kind === 'filament', `Unknown kind of preset "${kind}".`); return Object.fromEntries(Object.entries(settingsOf(session.library.resolve(kind, name))).map(([key, value]) => { const one = (Array.isArray(value) ? value[0] : value) ?? ''; return [key, one === 'nil' ? '' : one]; })); },
    problems: () => session.issues(), clear: (printer) => session.clear(printer),
    project: () => documents.write(session.project), data: (names) => documents.data(names),
    load: (project, data) => { const next = documents.read(session.project, project, data); if (Array.isArray(next)) return next; session.load(next); return []; },
    open: (name, bytes) => session.open(name, bytes), setPrinter: (name) => session.setPrinter(name),
    setProcess: (process) => { if (!session.library.printer(session.project.printer).processes.includes(process)) throw new Error(`This printer has no process "${process}".`); session.edit('Process', (p) => ({ ...p, process })); },
    setFilament: (slot, change) => { check(Number.isInteger(slot) && slot >= 1 && slot <= 16, 'A project has 1 to 16 filaments.'); if (change.preset && !session.library.printer(session.project.printer).filaments.includes(change.preset)) throw new Error(`This printer has no filament "${change.preset}".`); if (change.colour && !/^#[0-9a-f]{6}$/i.test(change.colour)) throw new Error('A colour is #RRGGBB.'); session.edit('Filament', (p) => { const filaments = [...p.filaments]; while (filaments.length < slot) filaments.push({ ...filaments[0]! }); filaments[slot - 1] = { ...filaments[slot - 1]!, ...change }; return { ...p, filaments }; }); },
    set: (change, id) => {
      const object = session.project.objects.find((o) => o.id === id), part = session.project.objects.flatMap((o) => o.parts).find((x) => x.id === id);
      if (id === undefined) session.edit('Setting', (p) => ({ ...p, settings: merge(p.settings, change) }));
      else if (object) session.editObject('Setting', id, (o) => ({ ...o, settings: merge(o.settings, change) }));
      else if (part) session.editPart('Setting', id, (x) => ({ ...x, settings: merge(x.settings, change) }));
      else throw new Error(GONE);
    },
    addShape: (shape, size, plate = 0) => { const mesh = solid(shape, size); check(session.project.plates[plate], 'That plate is not in the project.'); return session.addMesh(`${shape[0]!.toUpperCase()}${shape.slice(1)}`, mesh, plate); },
    addVolume: (object, type, shape, size, [x, y, z]) => { const mesh = solid(shape, size); partType(type); check(session.project.objects.some((o) => o.id === object), GONE); check(finite(x, y, z), 'A place is three lengths in millimetres.'); return session.addPart(object, type, mesh, shape, { x, y, z }); },
    addText: async (text, options) => { if (options.type !== undefined) partType(options.type); const made = await (await import('./text')).addText(session, text, options); return made.part ?? made.object; },
    cut: (object, instance, axis, at, keep = 'both') => { check([0, 1, 2].includes(axis) && finite(at) && ['both', 'above', 'below'].includes(keep), 'A cut goes across 0, 1 or 2 for X, Y or Z, at a distance in millimetres.'); return session.cut(object, instance, axis, at, keep); },
    painted: (part, kind) => painting(partOf(part), kind),
    paint: (id, { kind, state, shape, radius, scale, points }) => {
      const part = partOf(id), before = part.paint?.[kind], most = { color: session.project.filaments.length, supports: 2, seam: 2, fuzzy_skin: 1 }[kind], faces = part.mesh.indices.length / 3;
      check(PAINT_KINDS.includes(kind), `Unknown painting "${kind}".`); check(part.type === 'normal_part', 'Only solid parts can be painted.');
      check(Number.isInteger(state) && state >= 0 && state <= most, kind === 'color' ? `There is no filament ${state} to paint with.` : `There is no ${state} to paint for ${kind}.`);
      check(shape === 'fill' || (shape === 'brush' && finite(radius, scale) && radius > 0 && scale > 0), 'A brush needs a radius and a scale.');
      for (const { face, at } of points) check(Number.isInteger(face) && face >= 0 && face < faces && at.length === 3 && finite(...at), 'A point to paint is not on the part.');
      if (!points.length) return painting(part, kind);
      session.paint(id, kind, state, shape === 'fill' ? points.reduce((marks, { face }) => paintFill(part.mesh, marks, face, 30, state), before) ?? new Map() : paintStroke(part.mesh, before, points, radius / scale, state));
      return painting(partOf(id), kind);
    },
    remove: (ids) => session.remove(ids), arrange: () => session.arrange(), undo: () => session.undo(), redo: () => session.redo(),
    slice: (plate) => session.slice(plate), cancel: () => session.cancel(), toolpath: (plate) => session.toolpath(plate), save: () => writeProject(session.library, session.project),
  };
  port.onmessage = async ({ data: { id, method, args } }) => {
    try { if (!Object.hasOwn(calls, method)) throw new Error(`Unknown call "${method}".`); const value = await (calls[method as keyof StudioCalls] as (...a: unknown[]) => unknown)(...args); port.postMessage({ id, value }, (HANDED[method as keyof StudioCalls] as ((v: unknown) => Transferable[]) | undefined)?.(value) ?? []); }
    catch (error) { port.postMessage({ id, error: { message: (error as Error).message, name: (error as Error).name } }); }
  };
  session.subscribe(() => send('change', summary()));
  return send;
}
