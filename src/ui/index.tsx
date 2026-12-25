import { render } from 'preact';
import { StudioSession, type SliceOutcome } from '../core';
import { browserEngine, canSlice, loadPresets } from '../engine/browser';
import { App } from './app';
import './style.css';
export interface StudioOptions {
  /** The folder that serves `engine/` and `presets/`, ending in a slash. */
  base: string;
  printer?: string;
  /** Another address for `bambu-slicer.js`, on this page's own origin. */
  engine?: string;
  /** Files to open at the start. */
  files?: { name: string; bytes: Uint8Array }[];
  onProgress?: (fraction: number) => void;
  onSliced?: (outcome: SliceOutcome) => void;
  /** Takes over saving; without it the project is downloaded. */
  onSave?: (name: string, file: Uint8Array) => void;
}
export interface MountedStudio { session: StudioSession; unmount(): void }
/** Puts the full studio inside `host`. For your own interface, use `StudioSession` from the core instead. */
export async function mountStudio(host: HTMLElement, options: StudioOptions): Promise<MountedStudio> {
  let report: (fraction: number) => void = () => undefined;
  const library = await loadPresets(`${options.base}presets/`);
  const session = new StudioSession({ library, engine: browserEngine(`${options.base}engine/`, (fraction) => { report(fraction); options.onProgress?.(fraction); }, options.engine), ...(options.printer ? { printer: options.printer } : {}) });
  for (const file of options.files ?? []) session.open(file.name, file.bytes);
  render(<App session={session} canSlice={canSlice()} onProgress={(listener) => { report = listener; }} {...(options.onSliced ? { onSliced: options.onSliced } : {})} {...(options.onSave ? { onSave: options.onSave } : {})} />, host);
  return { session, unmount: () => { session.cancel(); render(null, host); } };
}
