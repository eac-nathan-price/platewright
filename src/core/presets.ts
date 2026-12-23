export type Value = string | string[];
export type Preset = Record<string, Value>;
export type PresetKind = 'machine' | 'process' | 'filament';
export interface PrinterEntry {
  name: string; model: string; nozzle: string; bed: string[]; height: number; extruders: number;
  defaultProcess: string; defaultFilaments: string[]; processes: string[]; filaments: string[];
}
export interface OptionInfo {
  type: string; nullable?: boolean; category?: string; label?: string; unit?: string;
  /** A list option's built-in value, used where a preset leaves it out. */
  fallback?: string; min?: number; max?: number; choices?: [string, string][];
}
export interface PresetData {
  index: { version: number; source: string; printers: PrinterEntry[] };
  machine: Record<string, Preset>; process: Record<string, Preset>; filament: Record<string, Preset>;
  options: Record<string, OptionInfo>; filamentInfo: string;
}
const list = (value: Value | undefined): string[] => (value === undefined || value === '' ? [] : typeof value === 'string' ? [value] : value);

export class PresetLibrary {
  private readonly resolved = new Map<string, Preset>();
  constructor(readonly data: PresetData) {}
  get printers(): readonly PrinterEntry[] { return this.data.index.printers; }
  printer(name: string): PrinterEntry {
    const found = this.printers.find((printer) => printer.name === name);
    if (!found) throw new Error(`Unknown printer "${name}".`);
    return found;
  }
  /** The preset with everything it inherits. Do not modify the result. */
  resolve(kind: PresetKind, name: string): Preset {
    const key = `${kind}/${name}`;
    const known = this.resolved.get(key);
    if (known) return known;
    const own = this.data[kind][name];
    if (!own) throw new Error(`Unknown ${kind} preset "${name}".`);
    const merged: Preset = Object.assign({}, ...[...list(own['inherits']), ...list(own['include'])].map((parent) => this.resolve(kind, parent)), own);
    delete merged['inherits'];
    delete merged['include'];
    this.resolved.set(key, merged);
    return merged;
  }
  bedSize(printer: PrinterEntry): { width: number; depth: number } {
    const corners = printer.bed.map((corner) => corner.split('x').map(Number));
    return { width: Math.max(...corners.map((c) => c[0] ?? 0)), depth: Math.max(...corners.map((c) => c[1] ?? 0)) };
  }
}
