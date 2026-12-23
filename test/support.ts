import { fork } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { IDENTITY, PresetLibrary, translation, type EngineReply, type Mesh, type Part, type PartType, type Project, type RunEngine, type Settings, type StudioObject } from '../src/core';
const json = (name: string) => JSON.parse(readFileSync(resolve('presets', `${name}.json`), 'utf8'));
export const library = new PresetLibrary({ index: json('index'), machine: json('machine'), process: json('process'), filament: json('filament'), options: json('options'), filamentInfo: readFileSync(resolve('presets/filament_info.json'), 'utf8') });
export const runEngine: RunEngine = (job) => new Promise<EngineReply>((done, fail) => {
  const child = fork(resolve('engine/run-node.cjs'), { serialization: 'advanced', stdio: 'ignore' });
  child.once('message', (reply) => done(reply as EngineReply));
  child.once('error', fail);
  child.once('exit', (code) => fail(new Error(`engine process ended (${code})`)));
  child.send(job);
});
export function box(width: number, depth: number, height: number): Mesh {
  const [x, y] = [width / 2, depth / 2];
  return { positions: new Float32Array([-x, -y, 0, x, -y, 0, x, y, 0, -x, y, 0, -x, -y, height, x, -y, height, x, y, height, -x, y, height]), indices: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) };
}
let id = 1;
export const part = (type: PartType, mesh: Mesh, settings: Settings = {}, z = 0): Part => ({ id: id++, name: type, type, mesh, matrix: translation(0, 0, z), settings });
export const object = (parts: Part[], plate = 0, more: Partial<StudioObject> = {}): StudioObject => ({ id: id++, name: 'cube', parts, instances: [{ id: id++, plate, matrix: translation(128, 128, 0), printable: true }], settings: {}, filament: 1, layerRanges: [], ...more });
export function project(objects: StudioObject[], more: Partial<Project> = {}): Project {
  const printer = library.printer(more.printer ?? 'Bambu Lab X1 Carbon 0.4 nozzle');
  return { name: 'test', printer: printer.name, process: printer.defaultProcess, bedType: 'Textured PEI Plate', settings: {}, filaments: [{ preset: printer.filaments.find((name) => name.startsWith('Bambu PLA Basic'))!, colour: '#ffffff', settings: {} }], objects, plates: [{ id: 1, name: '', locked: false, settings: {} }], ...more };
}
export { IDENTITY };
