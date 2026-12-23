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
export interface StudioCalls {
  summary(): StudioSummary;
  printers(): { name: string; model: string; nozzle: string; processes: string[]; filaments: string[] }[];
  open(name: string, bytes: Uint8Array): { notes: string[] };
  setPrinter(name: string): void;
  setProcess(name: string): void;
  setFilament(slot: number, change: { preset?: string; colour?: string }): void;
  /** Changes settings for everything, or for the object or part with this id. `null` clears one. */
  set(settings: Record<string, string | null>, id?: number): void;
  addVolume(object: number, type: 'modifier_part' | 'negative_part' | 'support_blocker' | 'support_enforcer' | 'normal_part', shape: StudioShape, size: [number, number, number], at: [number, number, number]): number;
  remove(ids: number[]): void;
  arrange(): void;
  undo(): void;
  redo(): void;
  slice(plate?: number): StudioSlice;
  cancel(): void;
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
  timeoutMs?: number;
}
const CALLS: (keyof StudioCalls)[] = ['summary', 'printers', 'open', 'setPrinter', 'setProcess', 'setFilament', 'set', 'addVolume', 'remove', 'arrange', 'undo', 'redo', 'slice', 'cancel', 'save'];

/** Opens the studio inside `host` and resolves once it is ready. */
export function connectStudio(host: HTMLElement, options: ConnectOptions): Promise<StudioClient> {
  const frame = host.ownerDocument.createElement('iframe'), url = new URL('index.html', new URL(options.base, host.ownerDocument.baseURI));
  url.searchParams.set('embed', options.headless ? 'headless' : 'full');
  if (options.version) url.searchParams.set('v', options.version);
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
    frame.addEventListener('load', () => frame.contentWindow?.postMessage({ type: 'platewright:connect' }, url.origin, [port2]), { once: true });
    host.append(frame);
  });
}
