import type { StudioCalls, StudioEvents, StudioSummary } from './client';
import { boxMesh, coneMesh, cylinderMesh, sphereMesh, StudioSession, writeProject, type Mesh, type Settings } from './core';
import { canSlice } from './engine/browser';
/** Lets the page that framed the studio drive it. Only the parent page, from this origin, is answered. */
export function awaitParent(): Promise<MessagePort> {
  return new Promise((resolve) => {
    const listen = (event: MessageEvent) => {
      if (event.source !== parent || event.origin !== location.origin || event.data?.type !== 'platewright:connect' || !event.ports[0]) return;
      removeEventListener('message', listen);
      resolve(event.ports[0]);
    };
    addEventListener('message', listen);
  });
}
export function serve(session: StudioSession, port: MessagePort): <K extends keyof StudioEvents>(event: K, value: StudioEvents[K]) => void {
  const send = <K extends keyof StudioEvents>(event: K, value: StudioEvents[K]) => port.postMessage({ event, value });
  const summary = (): StudioSummary => { const p = session.project; return { name: p.name, printer: p.printer, process: p.process, settings: p.settings, plates: p.plates.length, printing: p.plates.flatMap((_, at) => (p.objects.some((o) => o.instances.some((i) => i.plate === at && i.printable)) ? [at] : [])), problems: session.problems(), canSlice: canSlice(), filaments: p.filaments.map(({ preset, colour }) => ({ preset, colour })), objects: p.objects.map((o) => ({ id: o.id, name: o.name, copies: o.instances.filter((i) => i.printable).length, settings: o.settings, parts: o.parts.map((x) => ({ id: x.id, name: x.name, type: x.type, settings: x.settings })) })) }; };
  const merge = (now: Settings, change: Record<string, string | null>): Settings => { const next = { ...now }; for (const [key, value] of Object.entries(change)) { if (!session.library.data.options[key]) throw new Error(`Unknown setting "${key}".`); if (value === null) delete next[key]; else next[key] = String(value); } return next; };
  const shapes: Record<string, () => Mesh> = { cube: () => boxMesh(1, 1, 1), cylinder: () => cylinderMesh(0.5, 1), sphere: () => sphereMesh(0.5), cone: () => coneMesh(0.5, 1) };
  const calls: { [K in keyof StudioCalls]: (...args: Parameters<StudioCalls[K]>) => ReturnType<StudioCalls[K]> | Promise<ReturnType<StudioCalls[K]>> } = {
    summary, printers: () => session.library.printers.map(({ name, model, nozzle, processes, filaments }) => ({ name, model, nozzle, processes, filaments })),
    open: (name, bytes) => session.open(name, bytes), setPrinter: (name) => session.setPrinter(name),
    setProcess: (process) => { if (!session.library.printer(session.project.printer).processes.includes(process)) throw new Error(`This printer has no process "${process}".`); session.edit('Process', (p) => ({ ...p, process })); },
    setFilament: (slot, change) => { if (change.preset && !session.library.printer(session.project.printer).filaments.includes(change.preset)) throw new Error(`This printer has no filament "${change.preset}".`); if (change.colour && !/^#[0-9a-f]{6}$/i.test(change.colour)) throw new Error('A colour is #RRGGBB.'); session.edit('Filament', (p) => { const filaments = [...p.filaments]; while (filaments.length < slot) filaments.push({ ...filaments[0]! }); filaments[slot - 1] = { ...filaments[slot - 1]!, ...change }; return { ...p, filaments }; }); },
    set: (change, id) => {
      const object = session.project.objects.find((o) => o.id === id), part = session.project.objects.flatMap((o) => o.parts).find((x) => x.id === id);
      if (id === undefined) session.edit('Setting', (p) => ({ ...p, settings: merge(p.settings, change) }));
      else if (object) session.editObject('Setting', id, (o) => ({ ...o, settings: merge(o.settings, change) }));
      else if (part) session.editPart('Setting', id, (x) => ({ ...x, settings: merge(x.settings, change) }));
      else throw new Error('That object is no longer in the project.');
    },
    addVolume: (object, type, shape, size, [x, y, z]) => { if (!session.project.objects.some((o) => o.id === object)) throw new Error('That object is no longer in the project.'); const mesh = shapes[shape]!(); return session.addPart(object, type, { indices: mesh.indices, positions: mesh.positions.map((v, i) => v * size[i % 3]!) }, shape, { x, y, z }); },
    remove: (ids) => session.remove(ids), arrange: () => session.arrange(), undo: () => session.undo(), redo: () => session.redo(),
    slice: (plate) => session.slice(plate), cancel: () => session.cancel(), save: () => writeProject(session.library, session.project),
  };
  port.onmessage = async ({ data: { id, method, args } }) => {
    try { if (!Object.hasOwn(calls, method)) throw new Error(`Unknown call "${method}".`); port.postMessage({ id, value: await (calls[method as keyof StudioCalls] as (...a: unknown[]) => unknown)(...args) }); }
    catch (error) { port.postMessage({ id, error: { message: (error as Error).message, name: (error as Error).name } }); }
  };
  session.subscribe(() => send('change', summary()));
  return send;
}
