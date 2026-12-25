import { strToU8, zipSync, type Zippable } from 'fflate';
import { projectConfig } from './config';
import type { PresetLibrary } from './presets';
import { PAINT_KINDS } from './paint';
import type { Matrix, Mesh, Paint, Project, Settings } from './types';

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';
const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const num = (value: number) => { if (!Number.isFinite(value)) throw new Error('The model has an invalid number.'); return String(Math.round(value * 1e6) / 1e6); };
const meta = (key: string, value: string | number | boolean) => `<metadata key="${escape(key)}" value="${escape(String(value))}"/>`;
const metas = (settings: Settings) => Object.entries(settings).map(([key, value]) => meta(key, value)).join('');
const transform = (m: Matrix, dx = 0, dy = 0) => [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10], m[12]! + dx, m[13]! + dy, m[14]].map((v) => num(v!)).join(' ');

/** Plates sit on a grid, a fifth of a plate apart, filling rows away from the viewer. */
export function plateOrigin(index: number, count: number, bed: { width: number; depth: number }): { x: number; y: number } {
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  return { x: (index % columns) * bed.width * 1.2, y: -Math.floor(index / columns) * bed.depth * 1.2 };
}
function meshXml({ positions, indices }: Mesh, paint: Paint = {}): string {
  const out: string[] = ['<mesh><vertices>'];
  for (let i = 0; i < positions.length; i += 3) out.push(`<vertex x="${num(positions[i]!)}" y="${num(positions[i + 1]!)}" z="${num(positions[i + 2]!)}"/>`);
  out.push('</vertices><triangles>');
  const painted = PAINT_KINDS.flatMap((kind) => (paint[kind]?.size ? [[kind, paint[kind]] as const] : []));
  for (let i = 0; i < indices.length; i += 3) out.push(`<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"${painted.map(([kind, marks]) => { const text = marks.get(i / 3); return text ? ` paint_${kind}="${escape(text)}"` : ''; }).join('')}/>`);
  out.push('</triangles></mesh>');
  return out.join('');
}

/** Writes the project as a 3MF the engine and desktop slicers of its family can open. */
export function writeProject(library: PresetLibrary, project: Project): Uint8Array {
  const bed = library.bedSize(library.printer(project.printer)), usual = project.settings['layer_height'] ?? String(library.resolve('process', project.process)['layer_height']);
  let nextId = 1;
  const resources: string[] = [], items: string[] = [], objects: string[] = [], ranges: string[] = [];
  const members = project.plates.map(() => [] as string[]);
  let identify = 1;
  project.objects.forEach((object, order) => {
    const components: string[] = [], parts: string[] = [];
    for (const part of object.parts) {
      const id = nextId++;
      resources.push(`<object id="${id}" type="model">${meshXml(part.mesh, part.paint)}</object>`);
      components.push(`<component objectid="${id}" transform="${transform(part.matrix)}"/>`);
      parts.push(`<part id="${id}" subtype="${part.type}">${meta('name', part.name)}${part.filament ? meta('extruder', part.filament) : ''}${metas(part.settings)}</part>`);
    }
    const id = nextId++;
    resources.push(`<object id="${id}" type="model"><components>${components.join('')}</components></object>`);
    objects.push(`<object id="${id}">${meta('name', object.name)}${meta('extruder', object.filament)}${metas(object.settings)}${parts.join('')}</object>`);
    object.instances.forEach((instance, index) => {
      const plate = members[instance.plate];
      if (!plate) throw new Error(`${object.name} is on plate ${instance.plate + 1}, which does not exist.`);
      const origin = plateOrigin(instance.plate, project.plates.length, bed);
      items.push(`<item objectid="${id}" transform="${transform(instance.matrix, origin.x, origin.y)}" printable="${instance.printable ? 1 : 0}"/>`);
      plate.push(`<model_instance>${meta('object_id', id)}${meta('instance_id', index)}${meta('identify_id', identify++)}</model_instance>`);
    });
    // The engine stops dead at a range that does not say its layer height.
    if (object.layerRanges.length) ranges.push(`<object id="${order + 1}">${object.layerRanges.map((range) => `<range min_z="${num(range.min)}" max_z="${num(range.max)}">${Object.entries({ extruder: '0', layer_height: object.settings['layer_height'] ?? usual, ...range.settings }).map(([key, value]) => `<option opt_key="${escape(key)}">${escape(value)}</option>`).join('')}</range>`).join('')}</object>`);
  });
  const plates = project.plates.map((plate, index) => `<plate>${meta('plater_id', index + 1)}${meta('plater_name', plate.name)}${meta('locked', plate.locked)}${metas(plate.settings)}${members[index]!.join('')}</plate>`);
  const files: Zippable = {
    '[Content_Types].xml': strToU8(`${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`),
    '_rels/.rels': strToU8(`${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel-1" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`),
    // The engine reads per-part settings and plates only from files that name its own format.
    '3D/3dmodel.model': strToU8(`${HEAD}<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">BambuStudio-${library.data.index.source.replace(/^v/, '')}</metadata><metadata name="BambuStudio:3mfVersion">1</metadata><metadata name="Title">${escape(project.name)}</metadata><resources>${resources.join('')}</resources><build>${items.join('')}</build></model>`),
    'Metadata/model_settings.config': strToU8(`${HEAD}<config>${objects.join('')}${plates.join('')}</config>`),
    'Metadata/project_settings.config': strToU8(JSON.stringify(projectConfig(library, project), null, 1)),
  };
  if (ranges.length) files['Metadata/layer_config_ranges.xml'] = strToU8(`${HEAD}<objects>${ranges.join('')}</objects>`);
  return zipSync(files, { level: 4 });
}
