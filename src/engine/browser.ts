import { PresetLibrary, type EngineReply, type RunEngine } from '../core';
/** The engine needs threads, which browsers allow only on a cross-origin isolated page. */
export const canSlice = (): boolean => typeof Worker === 'function' && globalThis.crossOriginIsolated === true;
/** Where another copy of the engine's script is served. It runs with this page's rights, so no other origin may serve it. */
export function ownEngine(url: string | null): string | undefined {
  if (!url) return undefined;
  const { href, origin } = new URL(url, location.href);
  if (origin !== location.origin) throw new Error('The engine has to be served from this page\'s own origin.');
  return href;
}
/** `base` is the folder that serves `engine/`, ending in a slash. `script` runs another copy of `bambu-slicer.js`, with its `.wasm` beside it. */
export function browserEngine(base: string, onProgress?: (fraction: number) => void, script?: string): RunEngine {
  return (job, signal) => new Promise<EngineReply>((resolve, reject) => {
    if (!canSlice()) { reject(new Error('Slicing needs a cross-origin isolated page.')); return; }
    signal?.throwIfAborted();
    const worker = new Worker(new URL('run-browser.js', new URL(base, document.baseURI)));
    const stop = () => { worker.terminate(); signal?.removeEventListener('abort', cancel); };
    const cancel = () => { stop(); reject(signal!.reason); };
    signal?.addEventListener('abort', cancel, { once: true });
    worker.onerror = (event) => { stop(); reject(new Error(event.message || 'The slicer could not start.')); };
    worker.onmessage = ({ data }) => { if (data.reply) { stop(); resolve(data.reply); } else onProgress?.(data.progress); };
    worker.postMessage({ ...job, script });
  });
}
export async function loadPresets(base: string): Promise<PresetLibrary> {
  const get = async (name: string) => { const response = await fetch(new URL(name, new URL(base, document.baseURI))); if (!response.ok) throw new Error('The printer presets could not be loaded.'); return response; };
  const [index, machine, process, filament, options] = await Promise.all(['index', 'machine', 'process', 'filament', 'options'].map(async (name) => (await get(`${name}.json`)).json()));
  return new PresetLibrary({ index, machine, process, filament, options, filamentInfo: await (await get('filament_info.json')).text() });
}
