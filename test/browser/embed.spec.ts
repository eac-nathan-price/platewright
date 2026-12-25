import { expect, test } from '@playwright/test';
import type * as Client from '../../src/client';
declare const client: typeof Client;
test.beforeEach(async ({ page }) => {
  // A host page of its own, which is not isolated itself: only the studio's frame is.
  await page.route('**/host.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Host</title><div id="host" style="height:700px"></div><script type="module">import * as client from "/src/client/index.ts"; window.client = client; window.ready = true;</script>' }));
  await page.goto(`${process.env['STUDIO_URL']}host.html`);
  await page.waitForFunction('window.ready');
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
});
test('headless: a page with its own interface edits and slices without showing the studio', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const studio = await client.connectStudio(document.getElementById('host')!, { base: '/', headless: true }), progress: number[] = [];
    studio.on('progress', (value) => progress.push(value));
    await studio.setPrinter('Bambu Lab P1S 0.4 nozzle');
    const cube = 'v -10 -10 0\nv 10 -10 0\nv 10 10 0\nv -10 10 0\nv -10 -10 20\nv 10 -10 20\nv 10 10 20\nv -10 10 20\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n';
    await studio.open('cube.obj', new TextEncoder().encode(cube));
    const plain = (await studio.slice()).plates[0]!.grams, object = (await studio.summary()).objects[0]!.id;
    const volume = await studio.addVolume(object, 'modifier_part', 'cube', [16, 16, 16], [0, 0, 2]);
    await studio.set({ sparse_infill_density: '100%' }, volume);
    const dense = await studio.slice(), wrong = await studio.set({ no_such_setting: '1' }).catch((error: Error) => error.message);
    const summary = await studio.summary(), hidden = studio.frame.hidden, project = (await studio.save()).length;
    studio.close();
    return { plain, dense: dense.plates[0]!.grams, file: dense.file.length, wrong, printer: summary.printer, types: summary.objects[0]!.parts.map((p) => p.type), hidden, project, progress: progress.length, frames: document.querySelectorAll('iframe').length };
  });
  expect(seen).toMatchObject({ wrong: 'Unknown setting "no_such_setting".', printer: 'Bambu Lab P1S 0.4 nozzle', types: ['normal_part', 'modifier_part'], hidden: true, frames: 0 });
  expect(seen.dense).toBeGreaterThan(seen.plain + 1);
  expect(seen.file).toBeGreaterThan(10_000);
  expect(seen.project).toBeGreaterThan(1000);
});
test('headless: a host that keeps the document moves it between studios by name, paints, slices and previews', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const host = document.getElementById('host')!, connect = () => client.connectStudio(host, { base: '/', headless: true });
    const [one, two] = await Promise.all([connect(), connect()]);
    // A 30 mm cube as a binary STL, turned out of a list of corners.
    const corner = [[0, 0, 0], [30, 0, 0], [30, 30, 0], [0, 30, 0], [0, 0, 30], [30, 0, 30], [30, 30, 30], [0, 30, 30]], faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const stl = new Uint8Array(84 + 50 * faces.length), view = new DataView(stl.buffer);
    view.setUint32(80, faces.length, true);
    faces.flat().forEach((c, i) => corner[c]!.forEach((v, axis) => view.setFloat32(96 + Math.floor(i / 3) * 50 + (i % 3) * 12 + axis * 4, v, true)));
    await one.clear('Bambu Lab P1S 0.4 nozzle');
    await one.open('cube.stl', stl);
    const object = (await one.summary()).objects[0]!.id, volume = await one.addVolume(object, 'modifier_part', 'cylinder', [10, 10, 10], [0, 0, 5]);
    await one.set({ wall_loops: '5' }, volume);
    await one.setFilament(2, { colour: '#c12e1f' });
    const plain = await one.project(), names = plain.objects[0]!.parts.map((p) => p.mesh), missing = await two.load(plain), untouched = (await two.summary()).objects.length;
    const loaded = await two.load(plain, await one.data(missing)), again = await two.project();
    const part = plain.objects[0]!.parts[0]!, mesh = (await two.data([part.mesh]))[part.mesh] as { positions: Float32Array; indices: Uint32Array };
    const top = [...mesh.indices.keys()].filter((i) => i % 3 === 0).find((i) => [0, 1, 2].every((k) => mesh.positions[mesh.indices[i + k]! * 3 + 2] === 30))! / 3;
    const filled = await two.paint(part.id, { kind: 'color', state: 2, shape: 'fill', radius: 0, scale: 1, points: [{ face: top, at: [0, 0, 30] }] }), dabbed = await two.paint(part.id, { kind: 'color', state: 1, shape: 'brush', radius: 5, scale: 1, points: [{ face: top, at: [0, 0, 30] }] }), painted = await two.painted(part.id, 'color');
    const { plates } = await two.slice(0), path = await two.toolpath(0), unsliced = await two.toolpath(1).catch((error: Error) => error.message), painting = (await two.project()).objects[0]!.parts[0]!.paint;
    // The first studio never saw the painting: it has only its name.
    const behind = await one.load(await two.project());
    one.close(); two.close();
    return { same: JSON.stringify(again) === JSON.stringify(plain), names, missing, untouched, loaded, filled: filled.map((p) => [p.state, p.positions.length]), states: dabbed.map((p) => p.state).sort(), painted: JSON.stringify(painted.map((p) => p.positions.length)) === JSON.stringify(dabbed.map((p) => p.positions.length)), grams: plates[0]!.filamentGrams, layers: path.layers.length, moves: path.feature.length, starts: path.starts.length, tools: [...new Set(path.filament)].sort(), unsliced, painting, behind };
  });
  expect(seen).toMatchObject({ same: true, untouched: 0, loaded: [], filled: [[2, 18]], states: [1, 2], painted: true, unsliced: 'Plate 2 has not been sliced.', tools: [0, 1] });
  expect(seen.names).toHaveLength(2);
  expect(seen.missing).toEqual(seen.names);
  expect(seen.behind).toEqual([seen.painting!.color]);
  expect(seen.grams[1]).toBeGreaterThan(1);
  expect(seen.grams[2]).toBeGreaterThan(0.1);
  expect(seen.layers).toBeGreaterThan(100);
  expect(seen.starts).toBe(seen.moves * 3);
});
test('headless: the engine can be a copy the host serves, from its own origin only', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const host = document.getElementById('host')!, connect = (engine: string) => client.connectStudio(host, { base: '/', headless: true, engine });
    const studio = await connect('host-engine/bambu-slicer.js?v=7'), foreign = await connect('https://example.com/bambu-slicer.js').catch((error: Error) => error.message);
    await studio.addShape('cube', [20, 20, 5]);
    const { plates } = await studio.slice(0), asked = await (await fetch('/host-engine/asked')).json() as string[];
    const bare = await connect('/bare-engine/bambu-slicer.js'), refused = (await bare.addShape('cube', [20, 20, 5]), await bare.slice(0).catch((error: Error) => error.message));
    return { grams: plates[0]!.grams, refused, foreign, frames: document.querySelectorAll('iframe').length, asked };
  });
  expect(seen.grams).toBeGreaterThan(1);
  expect(seen).toMatchObject({ foreign: "The engine has to be served from this page's own origin.", refused: 'The slicer could not start its threads. Serve bambu-slicer.js with the headers run-browser.js has.', frames: 2 });
  expect([...new Set(seen.asked)].sort()).toEqual(['/host-engine/bambu-slicer.js?v=7', '/host-engine/bambu-slicer.wasm?v=7']);
});
test('full: the studio shows in the page and hands saving to it', async ({ page }) => {
  await page.evaluate(async () => {
    const studio = await client.connectStudio(document.getElementById('host')!, { base: '/' });
    studio.on('save', ({ name, file }) => { document.title = `${name} ${file.length > 1000}`; });
  });
  const studio = page.frameLocator('iframe');
  await studio.getByRole('button', { name: 'Add shape' }).click(); await studio.getByRole('menuitem', { name: 'Cone' }).click();
  await studio.getByRole('button', { name: 'Save' }).click();
  await expect(page).toHaveTitle('project.3mf true');
});
test('full: a file the host opens before the studio first paints shows in every panel', async ({ page }) => {
  // A slow machine: the first frame comes well after the host's calls.
  await page.addInitScript(() => { const paint = requestAnimationFrame.bind(window); window.requestAnimationFrame = (done) => setTimeout(() => paint(done), 500) as unknown as number; });
  await page.reload();
  await page.waitForFunction('window.ready');
  await page.evaluate(async () => {
    const studio = await client.connectStudio(document.getElementById('host')!, { base: '/' });
    await Promise.all([studio.setPrinter('Bambu Lab P1S 0.4 nozzle'), studio.open('wedge.obj', new TextEncoder().encode('v 0 0 0\nv 20 0 0\nv 0 20 0\nv 0 0 20\nf 1 3 2\nf 1 2 4\nf 2 3 4\nf 1 4 3\n'))]);
  });
  const studio = page.frameLocator('iframe');
  await expect(studio.getByRole('button', { name: 'wedge', exact: true }).first()).toBeVisible();
  await expect(studio.getByLabel('Model')).toHaveValue('Bambu Lab P1S');
  await expect(studio.getByRole('button', { name: 'Slice plate 1' })).toBeEnabled();
});
test('full: a slice the project outgrew is not reported, and the summary says which plates print', async ({ page }) => {
  const printing = await page.evaluate(async () => {
    const studio = await client.connectStudio(document.getElementById('host')!, { base: '/' }), heard: string[] = [];
    Object.assign(window, { studio, heard });
    studio.on('sliced', () => heard.push('sliced')); studio.on('change', () => heard.push('change'));
    await studio.open('block.obj', new TextEncoder().encode('v 0 0 0\nv 60 0 0\nv 60 60 0\nv 0 60 0\nv 0 0 60\nv 60 0 60\nv 60 60 60\nv 0 60 60\nf 1 4 3 2\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n'));
    const { printing, objects } = await studio.summary();
    return { printing, copies: objects.map((o) => o.copies) };
  });
  expect(printing).toEqual({ printing: [0], copies: [1] });
  const studio = page.frameLocator('iframe'), slice = studio.getByRole('button', { name: 'Slice plate 1' });
  await slice.click();
  await expect(studio.getByRole('button', { name: 'Stop' })).toBeVisible();
  await page.evaluate(() => (window as unknown as { studio: Client.StudioClient }).studio.set({ wall_loops: '4' }));
  await expect(slice).toBeVisible({ timeout: 40_000 });
  const heard = () => page.evaluate(() => (window as unknown as { heard: string[] }).heard.join(' '));
  expect(await heard()).toBe('change change');
  await slice.click();
  await expect.poll(heard, { timeout: 40_000 }).toBe('change change sliced');
});
