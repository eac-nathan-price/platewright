import { weld } from './geometry';
import type { Mesh } from './types';
export function readStl(bytes: Uint8Array): Mesh {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length >= 84 ? view.getUint32(80, true) : -1;
  if (count >= 0 && bytes.length >= 84 + count * 50 && (bytes.length === 84 + count * 50 || new TextDecoder().decode(bytes.subarray(0, 5)) !== 'solid')) {
    const out = new Float32Array(count * 9);
    for (let i = 0; i < count; i++) for (let k = 0; k < 9; k++) out[i * 9 + k] = view.getFloat32(84 + i * 50 + 12 + k * 4, true);
    return weld(out);
  }
  const numbers = [...new TextDecoder().decode(bytes).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);
  return weld(new Float32Array(numbers));
}
export function readObj(bytes: Uint8Array): Mesh {
  const points: number[][] = [], out: number[] = [];
  for (const line of new TextDecoder().decode(bytes).split('\n')) {
    const [kind, ...rest] = line.trim().split(/\s+/);
    if (kind === 'v') points.push(rest.slice(0, 3).map(Number));
    else if (kind === 'f') {
      const face = rest.map((corner) => { const n = Number.parseInt(corner, 10); const point = points[n < 0 ? points.length + n : n - 1]; if (!point) throw new Error('The model has a face with a missing corner.'); return point; });
      for (let i = 1; i + 1 < face.length; i++) out.push(...face[0]!, ...face[i]!, ...face[i + 1]!);
    }
  }
  return weld(new Float32Array(out));
}
