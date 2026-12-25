import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { IDENTITY, instanceBounds, meshBounds, weld, type Mesh, type PartType, type StudioSession } from './core';
// Loaded when text is first added, with or without the interface: it brings three.js and the font.
let font: Promise<ReturnType<FontLoader['parse']>> | undefined;
/** Raised letters, `size` tall and `depth` thick. */
async function textMesh(text: string, size: number, depth: number): Promise<Mesh> {
  font ??= import('./font/helvetiker_bold.json').then((data) => new FontLoader().parse(data.default as never));
  const letters = await font, missing = [...text].find((letter) => !(letter in letters.data.glyphs));
  if (missing) throw new Error(`The font has no "${missing}".`);
  const shape = new TextGeometry(text, { font: letters, size, depth, curveSegments: 6, bevelEnabled: false }), flat = shape.index ? shape.toNonIndexed() : shape;
  try { return weld(flat.getAttribute('position').array as Float32Array); } finally { shape.dispose(); flat.dispose(); }
}
/** Adds letters as an object of their own, or as a part on top of `object`; a part that is not solid goes into it instead. */
export async function addText(session: StudioSession, text: string, { size, depth, plate = 0, object: on, type = 'normal_part' }: { size: number; depth: number; plate?: number; object?: number; type?: PartType }): Promise<{ object: number; part?: number }> {
  const name = text.trim();
  if (!name) throw new Error('There is no text to add.');
  if (!(size > 0 && depth > 0 && Number.isFinite(size + depth))) throw new Error('Text needs a height and a depth in millimetres.');
  const mesh = await textMesh(name, size, depth);
  if (on === undefined) { if (!session.project.plates[plate]) throw new Error('That plate is not in the project.'); return { object: session.addMesh(name, mesh, plate) }; }
  const object = session.project.objects.find((o) => o.id === on);
  if (!object) throw new Error('That object is no longer in the project.');
  const { min, max } = instanceBounds(object, IDENTITY), letters = meshBounds(mesh), middle = (axis: 0 | 1) => (min[axis] + max[axis] - letters.min[axis] - letters.max[axis]) / 2;
  return { object: on, part: session.addPart(on, type, mesh, name, { x: middle(0), y: middle(1), z: max[2] - (type === 'normal_part' ? 0.05 : depth - 0.05) }) };
}
