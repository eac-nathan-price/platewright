import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { instanceBounds, readProject, StudioSession } from '../src/core';
import { library, runEngine } from './support';
const TETRA = '<vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/><vertex x="0" y="0" z="1"/></vertices><triangles><triangle v1="0" v2="2" v3="1"/><triangle v1="0" v2="1" v3="3"/><triangle v1="1" v2="2" v3="3"/><triangle v1="0" v2="3" v3="2"/></triangles>';
const file = (resources: string, build = '<item objectid="1"/>', more: Record<string, string> = {}, unit = 'millimeter') => zipSync({ '3D/3dmodel.model': strToU8(`<?xml version="1.0"?><!-- a > b --><model unit="${unit}"><resources>${resources}</resources><build>${build}</build></model>`), ...Object.fromEntries(Object.entries(more).map(([name, text]) => [name, strToU8(text)])) });
const mesh = (inner = TETRA) => `<object id="1" type="model"><mesh>${inner}</mesh></object>`;
const session = () => new StudioSession({ library, engine: runEngine });

describe('3MF files from strangers', () => {
  it.each(['Infinity', '1000000', '-3', '1.5', 'two'])('takes no filament number %s', (extruder) => {
    const s = session();
    s.open('a.3mf', file(mesh(), undefined, { 'Metadata/model_settings.config': `<config><object id="1"><metadata key="extruder" value="${extruder}"/></object></config>` }));
    expect(s.project.filaments).toHaveLength(1);
    expect(s.project.objects[0]!.filament).toBe(1);
  });
  it('refuses a small file that unfolds into thousands of parts', () => {
    const levels = Array.from({ length: 13 }, (_, i) => `<object id="${i + 2}"><components><component objectid="${i + 1}"/><component objectid="${i + 1}"/></components></object>`).join('');
    expect(() => readProject(library, file(mesh() + levels, '<item objectid="14"/>'))).toThrow('too big');
  });
  it('refuses files made to keep it busy, at once', { timeout: 10_000 }, () => {
    const model = (text: string) => zipSync({ '3D/3dmodel.model': strToU8(text) }), long = 3_000_000;
    for (const text of [`<model ${'a'.repeat(long)}><resources/></model>`, `<model a${' '.repeat(long)}b><resources/></model>`, `<${'m'.repeat(long)}`, `<model ${'a="" '.repeat(100)}/>`, '<model a="', '<model a=b/>'])
      expect(() => readProject(library, model(text))).toThrow('not a readable');
    expect(() => readProject(library, model(`<model>${'<a/>'.repeat(600_000)}</model>`))).toThrow('too big');
    expect(() => readProject(library, model(`<model><b>${`<triangle v1="0" v2="1" v3="2" paint_color="${'0'.repeat(240_000)}"/>`.repeat(45)}</b></model>`))).toThrow('too big');
  });
  it('refuses a file that refers to itself, and one that expands past the limit', () => {
    expect(() => readProject(library, file('<object id="1"><components><component objectid="1"/></components></object>'))).toThrow('too deeply');
    const bytes = file(mesh()), view = new DataView(bytes.buffer, bytes.byteOffset), directory = bytes.length - 22 - 0;
    const at = view.getUint32(directory + 16, true);
    view.setUint32(at + 24, 3_000_000_000, true); // The size the archive claims.
    expect(() => readProject(library, bytes)).toThrow('too big');
  });
  it.each([['v1="0" v2="2" v3="1"', 'v1="zero" v2="2" v3="1"'], ['v1="0" v2="2" v3="1"', 'v1="0" v2="1.9" v3="1"'], ['v1="0" v2="2" v3="1"', 'v1="0" v2="2"'], ['v1="0" v2="2" v3="1"', 'v1="0" v2="2" v3="9"']])('refuses the face %#', (from, to) => {
    expect(() => readProject(library, file(mesh(TETRA.replace(from, to))))).toThrow('missing corner');
  });
  it.each(['NaN', '1e39', '', 'Infinity'])('refuses the coordinate "%s"', (x) => {
    expect(() => readProject(library, file(mesh(TETRA.replace('x="1"', `x="${x}"`))))).toThrow('invalid number');
  });
  it('refuses broken markup at once, however long it is', () => {
    const start = performance.now();
    for (const text of ['<!--'.repeat(300_000), '<a b="'.repeat(300_000), '<model><resources'.repeat(100_000)]) expect(() => readProject(library, zipSync({ '3D/3dmodel.model': strToU8(text) }))).toThrow();
    expect(performance.now() - start).toBeLessThan(3000);
  });
  it('reads every unit as millimetres, places included', () => {
    const inches = `${mesh()}<object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 2 0 0"/></components></object>`;
    const { objects: [object] } = readProject(library, file(inches, '<item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 3 0"/>', {}, 'inch'));
    const { min, max } = instanceBounds(object!, object!.instances[0]!.matrix);
    [50.8, 76.2, 0].forEach((v, i) => expect(min[i]).toBeCloseTo(v, 3));
    [76.2, 101.6, 25.4].forEach((v, i) => expect(max[i]).toBeCloseTo(v, 3));
  });
  it('shares one mesh between the copies a file makes of it', () => {
    const { objects: [object] } = readProject(library, file(`${mesh()}<object id="2"><components><component objectid="1"/><component objectid="1"/></components></object>`, '<item objectid="2"/>'));
    expect(object!.parts).toHaveLength(2);
    expect(object!.parts[0]!.mesh).toBe(object!.parts[1]!.mesh);
  });
});
