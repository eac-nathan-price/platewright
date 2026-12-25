import { instanceBounds } from './geometry';
import type { Matrix, Project } from './types';
export interface ArrangeOptions { bed: { width: number; depth: number }; spacing?: number; margin?: number; /** Names a new plate. */ newId?: () => number }
/** Places every instance in rows, largest first, starting new plates as needed. Locked plates keep theirs. */
export function arrange(project: Project, { bed, spacing = 5, margin = 5, newId }: ArrangeOptions): Project {
  const boxes = project.objects.flatMap((object) => object.instances.filter((i) => !project.plates[i.plate]?.locked).map((instance) => {
    const b = instanceBounds(object, instance.matrix);
    return { id: instance.id, name: object.name, b, w: b.max[0] - b.min[0], d: b.max[1] - b.min[1] };
  })).sort((a, b) => b.d - a.d || b.w - a.w);
  const width = bed.width - 2 * margin, depth = bed.depth - 2 * margin;
  const plates = [...project.plates], open = plates.map((plate, index) => ({ index, locked: plate.locked, rows: [] as { y: number; d: number; x: number }[] })).filter((p) => !p.locked);
  const spots = new Map<number, { plate: number; x: number; y: number }>();
  for (const box of boxes) {
    if (box.w > width || box.d > depth) throw new Error(`${box.name} is too big for this build plate.`);
    let spot: { plate: number; x: number; y: number } | undefined;
    for (let at = 0; !spot; at++) {
      let plate = open[at];
      if (!plate) { plates.push({ id: newId?.() ?? Math.max(0, ...plates.map((p) => p.id)) + 1, name: '', locked: false, settings: {} }); plate = { index: plates.length - 1, locked: false, rows: [] }; open.push(plate); }
      let row = plate.rows.find((r) => r.x + box.w <= width && box.d <= r.d);
      if (!row) { const last = plate.rows.at(-1), y = last ? last.y + last.d + spacing : 0; if (y + box.d > depth) continue; plate.rows.push((row = { y, d: box.d, x: 0 })); }
      spot = { plate: plate.index, x: row.x, y: row.y };
      row.x += box.w + spacing;
    }
    spots.set(box.id, spot);
  }
  // Centre what landed on each plate.
  const shift = new Map(open.map((plate) => [plate.index, { x: (width - Math.max(0, ...plate.rows.map((r) => r.x - spacing))) / 2, y: (depth - Math.max(0, ...plate.rows.map((r) => r.y + r.d))) / 2 }]));
  const byId = new Map(boxes.map((box) => [box.id, box]));
  return { ...project, plates, objects: project.objects.map((object) => ({ ...object, instances: object.instances.map((instance) => {
    const spot = spots.get(instance.id), box = byId.get(instance.id);
    if (!spot || !box) return instance;
    const move = shift.get(spot.plate)!, m = [...instance.matrix] as number[];
    m[12]! += margin + move.x + spot.x - box.b.min[0]; m[13]! += margin + move.y + spot.y - box.b.min[1]; m[14]! -= box.b.min[2];
    return { ...instance, plate: spot.plate, matrix: m as Matrix };
  }) })) };
}
