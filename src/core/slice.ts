import type { PresetLibrary } from './presets';
import { writeProject } from './project-file';
import type { Project } from './types';

export interface EngineJob { files: { path: string; data: Uint8Array | string }[]; args: string[]; output: string; timeoutMs: number }
export interface EngineReply { result?: RawResult; project?: Uint8Array; log: string[]; error?: string }
export type RunEngine = (job: EngineJob, signal?: AbortSignal) => Promise<EngineReply>;
interface RawResult { return_code?: number; error_string?: string; sliced_plates?: { id?: number; total_predication?: number; warning_message?: string; filaments?: { id?: number; total_used_g?: number }[] }[] }
export interface SlicedPlate { plate: number; seconds: number; grams: number; filamentGrams: Record<number, number>; warning?: string }
export interface SliceOutcome { plates: SlicedPlate[]; file: Uint8Array }
export class SliceError extends Error { constructor(message: string, readonly log: readonly string[]) { super(message); this.name = 'SliceError'; } }

/** `plate` is zero-based; leave it out to slice every plate. */
export async function sliceProject(run: RunEngine, library: PresetLibrary, project: Project, options: { plate?: number; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<SliceOutcome> {
  const output = 'sliced.gcode.3mf';
  const reply = await run({
    files: [{ path: '/bambu/resources/info/filament_info.json', data: library.data.filamentInfo }, { path: '/in/project.3mf', data: writeProject(library, project) }],
    args: ['--allow-newer-file=1', '--slice', String(options.plate === undefined ? 0 : options.plate + 1), '--outputdir', '/out', '--export-3mf', output, '/in/project.3mf'],
    output, timeoutMs: options.timeoutMs ?? 300_000,
  }, options.signal);
  if (reply.error || reply.result?.return_code !== 0 || !reply.project) throw new SliceError(reply.error || reply.result?.error_string || 'Slicing failed.', reply.log);
  const plates = (reply.result.sliced_plates ?? []).map((plate, index): SlicedPlate => {
    const filamentGrams: Record<number, number> = {};
    for (const filament of plate.filaments ?? []) if (filament.id) filamentGrams[filament.id] = (filamentGrams[filament.id] ?? 0) + (filament.total_used_g ?? 0);
    return { plate: (plate.id ?? index + 1) - 1, seconds: plate.total_predication ?? 0, grams: Object.values(filamentGrams).reduce((a, b) => a + b, 0), filamentGrams, ...(plate.warning_message ? { warning: plate.warning_message } : {}) };
  });
  return { plates, file: reply.project };
}
