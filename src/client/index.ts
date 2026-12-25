// SPDX-License-Identifier: MIT
// The part another application includes. It holds no studio code: it opens the studio in a frame of
// its own and talks to it by messages, with the studio's interface showing or hidden.
export interface StudioSlice { plates: { plate: number; seconds: number; grams: number; filamentGrams: Record<number, number>; warning?: string }[]; file: Uint8Array }
export interface StudioSummary {
  name: string; printer: string; process: string; settings: Record<string, string>; plates: number;
  /** The plates with something to print, counted from 0. */
  printing: number[]; problems: string[]; canSlice: boolean;
  filaments: { preset: string; colour: string }[];
  /** `copies` counts the ones that print. */
  objects: { id: number; name: string; copies: number; settings: Record<string, string>; parts: { id: number; name: string; type: string; settings: Record<string, string> }[] }[];
}
export type StudioShape = 'cube' | 'cylinder' | 'sphere' | 'cone';
export type StudioPartType = 'normal_part' | 'negative_part' | 'modifier_part' | 'support_blocker' | 'support_enforcer';
export type StudioPaintKind = 'color' | 'supports' | 'seam' | 'fuzzy_skin';
/** A whole project as plain data, for an application that keeps the document itself. Matrices are column-major 4x4. */
export interface StudioProject {
  name: string; printer: string; process: string; bedType: string;
  /** Changes over the process preset. */
  settings: Record<string, string>;
  filaments: { preset: string; colour: string; settings: Record<string, string> }[];
  plates: { id: number; name: string; locked: boolean; settings: Record<string, string> }[];
  objects: StudioProjectObject[];
}
export interface StudioProjectObject {
  id: number; name: string; filament: number; settings: Record<string, string>;
  layerRanges: { min: number; max: number; settings: Record<string, string> }[];
  /** `matrix` is relative to the front left corner of the plate. */
  instances: { id: number; plate: number; matrix: number[]; printable: boolean }[];
  parts: StudioProjectPart[];
}
export interface StudioProjectPart {
  id: number; name: string; type: StudioPartType; matrix: number[]; settings: Record<string, string>; filament?: number;
  /** The names of the part's mesh and painting: see `data` and `load`. */
  mesh: string; paint?: Partial<Record<StudioPaintKind, string>>;
}
/** What a project's names stand for: a mesh, or painting as text. The same content always has the same name unless `load` gave it another. */
export type StudioData = { positions: Float32Array; indices: Uint32Array } | { paint: string };
export interface StudioPrinter { name: string; model: string; nozzle: string; processes: string[]; filaments: string[]; defaultProcess: string; bed: { width: number; depth: number }; height: number }
/** One setting as an interface shows it. `value` is text whatever the type. */
export interface StudioSetting { key: string; label: string; page: string; group: string; type: 'choice' | 'switch' | 'number' | 'percent' | 'text'; unit?: string; min?: number; max?: number; choices?: [value: string, label: string][] }
export interface StudioCatalog { beds: string[]; process: StudioSetting[]; filament: StudioSetting[] }
/** `stops` is true when the project will not slice as it is. `fix` holds the project settings that resolve it. */
export interface StudioProblem { message: string; stops: boolean; fix?: Record<string, string>; object?: number }
/** Painted faces by state, as loose triangles in the part's own coordinates: nine numbers each. */
export type StudioPainted = { state: number; positions: Float32Array }[];
/** `at` is in the part's own coordinates, on its face number `face`. `radius` is in millimetres as printed; `scale` is the part's size on the plate. */
export interface StudioStroke { kind: StudioPaintKind; state: number; shape: 'brush' | 'fill'; radius: number; scale: number; points: { face: number; at: [number, number, number] }[] }
/** The moves of one plate, in print order. `feature` indexes `features`; 0 is travel. */
export interface StudioToolpath {
  starts: Float32Array; ends: Float32Array; feature: Uint8Array; filament: Uint8Array; width: Float32Array; height: Float32Array; speed: Float32Array;
  features: string[]; layers: { z: number; first: number }[]; filamentMm: number;
}
export interface StudioCalls {
  summary(): StudioSummary;
  printers(): StudioPrinter[];
  /** Every setting a project or a filament can change. */
  catalog(): StudioCatalog;
  /** A preset's own values, by setting. */
  preset(kind: 'process' | 'filament', name: string): Record<string, string>;
  problems(): StudioProblem[];
  /** Starts an empty project. */
  clear(printer?: string): void;
  /** The project as plain data. Meshes and painting are only named in it. */
  project(): StudioProject;
  /** Replaces the project. Answers the names it has no data for; if there are any, nothing has changed. */
  load(project: StudioProject, data?: Record<string, StudioData>): string[];
  data(names: string[]): Record<string, StudioData>;
  open(name: string, bytes: Uint8Array): { notes: string[] };
  setPrinter(name: string): void;
  setProcess(name: string): void;
  setFilament(slot: number, change: { preset?: string; colour?: string }): void;
  /** Changes settings for everything, or for the object or part with this id. `null` clears one. */
  set(settings: Record<string, string | null>, id?: number): void;
  /** Adds an object, in millimetres. Answers its id. */
  addShape(shape: StudioShape, size: [number, number, number], plate?: number): number;
  addVolume(object: number, type: StudioPartType, shape: StudioShape, size: [number, number, number], at: [number, number, number]): number;
  /** Letters as a new object, or on top of `object` as a part of `type`. Answers the new object's or part's id. */
  addText(text: string, options: { size: number; depth: number; plate?: number; object?: number; type?: StudioPartType }): number;
  remove(ids: number[]): void;
  /** Cuts one copy across X, Y or Z, `at` millimetres from its plate's corner. Answers the ids of what is left. */
  cut(object: number, instance: number, axis: 0 | 1 | 2, at: number, keep?: 'both' | 'above' | 'below'): number[];
  /** Paints a part and answers all its painting of that kind. */
  paint(part: number, stroke: StudioStroke): StudioPainted;
  painted(part: number, kind: StudioPaintKind): StudioPainted;
  arrange(): void;
  undo(): void;
  redo(): void;
  slice(plate?: number): StudioSlice;
  cancel(): void;
  /** The moves of a plate in the last slice. */
  toolpath(plate: number): StudioToolpath;
  /** The project as a 3MF. */
  save(): Uint8Array;
}
export interface StudioEvents { change: StudioSummary; progress: number; sliced: StudioSlice; save: { name: string; file: Uint8Array } }
export type StudioApi = { [K in keyof StudioCalls]: (...args: Parameters<StudioCalls[K]>) => Promise<ReturnType<StudioCalls[K]>> };
export interface StudioClient extends StudioApi {
  readonly frame: HTMLIFrameElement;
  on<K extends keyof StudioEvents>(event: K, listener: (value: StudioEvents[K]) => void): () => void;
  close(): void;
}
export interface ConnectOptions {
  /** Where the studio is served, ending in a slash. Must be this page's own origin. */
  base: string;
  /** Without the studio's interface. */
  headless?: boolean;
  /** A `?v=` value, so a new release is not read from an old cache. */
  version?: string;
  /** Where `bambu-slicer.js` is served, if this page already has the same engine elsewhere. Must be this page's own origin. */
  engine?: string;
  timeoutMs?: number;
}
const CALLS: (keyof StudioCalls)[] = ['summary', 'printers', 'catalog', 'preset', 'problems', 'clear', 'project', 'load', 'data', 'open', 'setPrinter', 'setProcess', 'setFilament', 'set', 'addShape', 'addVolume', 'addText', 'remove', 'cut', 'paint', 'painted', 'arrange', 'undo', 'redo', 'slice', 'cancel', 'toolpath', 'save'];

/** Opens the studio inside `host` and resolves once it is ready. */
export function connectStudio(host: HTMLElement, options: ConnectOptions): Promise<StudioClient> {
  const frame = host.ownerDocument.createElement('iframe'), url = new URL('index.html', new URL(options.base, host.ownerDocument.baseURI));
  url.searchParams.set('embed', options.headless ? 'headless' : 'full');
  if (options.version) url.searchParams.set('v', options.version);
  if (options.engine) url.searchParams.set('engine', new URL(options.engine, host.ownerDocument.baseURI).href);
  frame.src = url.href;
  frame.title = '3D print studio';
  frame.allow = 'fullscreen; cross-origin-isolated';
  if (options.headless) { frame.hidden = true; frame.tabIndex = -1; } else frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
  const { port1: port, port2 } = new MessageChannel(), waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>(), listeners = new Map<string, Set<(value: never) => void>>();
  let last = 0;
  const close = () => { port.close(); frame.remove(); for (const { reject } of waiting.values()) reject(new Error('The studio was closed.')); waiting.clear(); };
  return new Promise((ready, fail) => {
    const timer = setTimeout(() => { close(); fail(new Error('The studio did not start.')); }, options.timeoutMs ?? 30_000);
    port.onmessage = ({ data }) => {
      if (data.ready) {
        clearTimeout(timer);
        const call = (method: string) => (...args: unknown[]) => new Promise((resolve, reject) => { waiting.set(++last, { resolve, reject }); port.postMessage({ id: last, method, args }); });
        ready({ ...(Object.fromEntries(CALLS.map((method) => [method, call(method)])) as unknown as StudioApi), frame, close, on: (event, listener) => { const set = listeners.get(event) ?? new Set(); listeners.set(event, set.add(listener as never)); return () => set.delete(listener as never); } });
      } else if (data.failed) { clearTimeout(timer); close(); fail(new Error(data.failed)); }
      else if (data.event) for (const listener of listeners.get(data.event) ?? []) listener(data.value as never);
      else { const entry = waiting.get(data.id); waiting.delete(data.id); if (data.error) entry?.reject(Object.assign(new Error(data.error.message), { name: data.error.name })); else entry?.resolve(data.value as never); }
    };
    frame.addEventListener('load', () => frame.contentWindow?.postMessage({ type: 'thin-slice:connect' }, url.origin, [port2]), { once: true });
    host.append(frame);
  });
}
