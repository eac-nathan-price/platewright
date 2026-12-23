import { strFromU8, unzipSync } from 'fflate';
/** The moves of one plate, in print order. */
export interface Toolpath {
  /** x, y, z of each move's end; the start is in `starts`. */
  starts: Float32Array; ends: Float32Array; feature: Uint8Array; filament: Uint8Array; width: Float32Array; height: Float32Array; speed: Float32Array;
  features: string[]; layers: { z: number; first: number }[]; filamentMm: number;
}
export const TRAVEL = 0;
export function plateGcode(sliced: Uint8Array, plate: number): string {
  const name = `Metadata/plate_${plate + 1}.gcode`, found = unzipSync(sliced, { filter: (file) => file.name === name })[name];
  if (!found) throw new Error(`Plate ${plate + 1} has not been sliced.`);
  return strFromU8(found);
}
export function readToolpath(gcode: string): Toolpath {
  const starts: number[] = [], ends: number[] = [], feature: number[] = [], filament: number[] = [], widths: number[] = [], heights: number[] = [], speeds: number[] = [];
  const features = ['Travel'], layers: Toolpath['layers'] = [];
  let x = 0, y = 0, z = 0, e = 0, f = 0, relative = false, relativeE = false, kind = 0, tool = 0, width = 0.4, height = 0.2, used = 0;
  const push = (nx: number, ny: number, nz: number, extruding: boolean) => {
    starts.push(x, y, z); ends.push(nx, ny, nz); feature.push(extruding ? kind : TRAVEL); filament.push(tool); widths.push(width); heights.push(height); speeds.push(f / 60);
    x = nx; y = ny; z = nz;
  };
  for (let from = 0; from < gcode.length; ) {
    let to = gcode.indexOf('\n', from);
    if (to < 0) to = gcode.length;
    const line = gcode.slice(from, to).trim();
    from = to + 1;
    if (line[0] === ';') {
      if (line.startsWith('; FEATURE: ')) { const name = line.slice(11); kind = features.indexOf(name); if (kind < 0) kind = features.push(name) - 1; }
      else if (line.startsWith('; LINE_WIDTH: ')) width = Number(line.slice(14)) || width;
      else if (line.startsWith('; LAYER_HEIGHT: ')) height = Number(line.slice(16)) || height;
      else if (line.startsWith('; Z_HEIGHT: ')) layers.push({ z: Number(line.slice(12)), first: feature.length });
      continue;
    }
    const code = /^([GMT]\d+)/.exec(line)?.[1];
    if (!code) continue;
    if (code === 'G90') { relative = false; relativeE = false; } else if (code === 'G91') { relative = true; relativeE = true; } else if (code === 'M82') relativeE = false; else if (code === 'M83') relativeE = true;
    else if (code[0] === 'T') { const next = Number(code.slice(1)); if (next < 64) tool = next; }
    else if (/^G(0|1|2|3|92)$/.test(code)) {
      const a: Record<string, number> = {};
      for (const m of line.split(';')[0]!.slice(code.length).matchAll(/([XYZEFIJ])(-?\d*\.?\d+)/g)) a[m[1]!] = Number(m[2]);
      if (code === 'G92') { x = a['X'] ?? x; y = a['Y'] ?? y; z = a['Z'] ?? z; e = a['E'] ?? e; continue; }
      f = a['F'] ?? f;
      const to = (axis: string, now: number) => (a[axis] === undefined ? now : relative ? now + a[axis] : a[axis]);
      const nx = to('X', x), ny = to('Y', y), nz = to('Z', z);
      const fed = a['E'] === undefined ? 0 : relativeE ? a['E'] : a['E'] - e;
      if (a['E'] !== undefined) e = relativeE ? e + a['E'] : a['E'];
      used += fed;
      if (code === 'G2' || code === 'G3') {
        const cx = x + (a['I'] ?? 0), cy = y + (a['J'] ?? 0), radius = Math.hypot(x - cx, y - cy), start = Math.atan2(y - cy, x - cx);
        let sweep = Math.atan2(ny - cy, nx - cx) - start;
        if (code === 'G3' && sweep <= 1e-9) sweep += 2 * Math.PI;
        if (code === 'G2' && sweep >= -1e-9) sweep -= 2 * Math.PI;
        const steps = Math.max(1, Math.min(180, Math.ceil(Math.abs(sweep) / (2 * Math.acos(Math.max(0, 1 - 0.02 / Math.max(radius, 0.021)))))));
        const z0 = z;
        for (let i = 1; i < steps; i++) push(cx + radius * Math.cos(start + (sweep * i) / steps), cy + radius * Math.sin(start + (sweep * i) / steps), z0 + ((nz - z0) * i) / steps, fed > 0);
        push(nx, ny, nz, fed > 0);
      } else if (nx !== x || ny !== y || nz !== z) push(nx, ny, nz, fed > 0 && (nx !== x || ny !== y));
    }
  }
  return { starts: new Float32Array(starts), ends: new Float32Array(ends), feature: new Uint8Array(feature), filament: new Uint8Array(filament), width: new Float32Array(widths), height: new Float32Array(heights), speed: new Float32Array(speeds), features, layers, filamentMm: used };
}
