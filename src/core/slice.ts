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

const ERROR = /\[error\]\s+(?:\[[^\]]*\]\s*)?(\S.*)$/;
/** Why the engine gave up, from its log: what it answers is often one general sentence for many causes. */
function reason(library: PresetLibrary, { log, result }: EngineReply): string {
  const errors = log.flatMap((line) => ERROR.exec(line)?.[1] ?? []), find = (pattern: RegExp) => errors.map((line) => pattern.exec(line)).find((match) => match);
  const invalid = find(/got error when validate: (.+)/)?.[1];
  if (invalid) return invalid;
  const listed = log.findIndex((line) => line.startsWith('Param values in 3mf/config error')), values = listed < 0 ? [] : log.slice(listed + 1), end = values.findIndex((line) => !/^\w+: /.test(line));
  const wrong = values.slice(0, end < 0 ? values.length : end).map((line) => { const [, key = '', text = ''] = /^(\w+): (.*)/.exec(line) ?? []; return `${library.data.options[key]?.label ?? key}: ${text.trim()}`.slice(0, 200); });
  if (wrong.length) return wrong.join('\n');
  const crossing = find(/gcode path conflicts found between (.+) and (.+)/);
  if (crossing) { const [a, b] = crossing.slice(1).map((name) => (name === 'WipeTower' ? 'the prime tower' : name)); return `Printing ${a} would run into ${b}. Move them apart.`; }
  const partly = find(/Found Object (.+) partly inside/)?.[1];
  if (partly) return `${partly} is partly outside the build plate.`;
  const empty = find(/^plate (\d+): Nothing to be sliced/)?.[1];
  if (empty) return `Plate ${empty} has nothing to print that is fully inside it.`;
  const said = result?.error_string?.trim();
  return (said && !/3mf|Bambu Studio/i.test(said) ? said : errors.at(-1)) ?? said ?? 'Slicing failed.';
}

/** `plate` is zero-based; leave it out to slice every plate. */
export async function sliceProject(run: RunEngine, library: PresetLibrary, project: Project, options: { plate?: number; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<SliceOutcome> {
  const output = 'sliced.gcode.3mf';
  const reply = await run({
    files: [{ path: '/bambu/resources/info/filament_info.json', data: library.data.filamentInfo }, { path: '/in/project.3mf', data: writeProject(library, project) }],
    args: ['--allow-newer-file=1', '--slice', String(options.plate === undefined ? 0 : options.plate + 1), '--outputdir', '/out', '--export-3mf', output, '/in/project.3mf'],
    output, timeoutMs: options.timeoutMs ?? 300_000,
  }, options.signal);
  if (reply.error || reply.result?.return_code !== 0 || !reply.project) throw new SliceError(reply.error || reason(library, reply), reply.log);
  const plates = (reply.result.sliced_plates ?? []).map((plate, index): SlicedPlate => {
    const filamentGrams: Record<number, number> = {};
    for (const filament of plate.filaments ?? []) if (filament.id) filamentGrams[filament.id] = (filamentGrams[filament.id] ?? 0) + (filament.total_used_g ?? 0);
    return { plate: (plate.id ?? index + 1) - 1, seconds: plate.total_predication ?? 0, grams: Object.values(filamentGrams).reduce((a, b) => a + b, 0), filamentGrams, ...(plate.warning_message ? { warning: plate.warning_message } : {}) };
  });
  return { plates, file: reply.project };
}
