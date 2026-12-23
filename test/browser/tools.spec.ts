import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
const shot = async (page: Page, name: string) => { if (process.env['SHOTS']) await page.screenshot({ path: `${process.env['SHOTS']}/${name}.png` }); };
/** What Save writes, as text. */
async function saved(page: Page): Promise<{ model: string; settings: Record<string, string[]> }> {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save' }).click();
  const files = unzipSync(readFileSync(await (await download).path()));
  return { model: strFromU8(files['3D/3dmodel.model']!), settings: JSON.parse(strFromU8(files['Metadata/project_settings.config']!)) };
}
const middle = async (page: Page) => { const box = (await page.getByLabel('Build plates').boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
test.beforeEach(async ({ page }) => {
  await page.goto(process.env['STUDIO_URL']!);
  await page.getByLabel('Add shape').selectOption({ label: 'Cube' });
  await expect(page.getByRole('button', { name: 'Cube', exact: true }).first()).toBeVisible();
  await page.getByLabel('Build plates').press('f');
});

test('paints a second colour with the brush and with fill, prints it, and erases it', async ({ page }) => {
  await page.getByRole('button', { name: 'Add filament' }).click();
  await page.getByRole('button', { name: 'Paint', exact: true }).click();
  const at = await middle(page);
  await page.mouse.move(at.x - 30, at.y); await page.mouse.down(); await page.mouse.move(at.x + 30, at.y, { steps: 6 }); await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveAttribute('title', 'Undo Paint');
  await shot(page, 'paint-brush');
  const stroke = (await saved(page)).model.match(/paint_color="([0-9A-F]+)"/g)!;
  expect(stroke.some((mark) => mark.length > 20)).toBe(true); // Faces are divided at the edge of the brush.
  // One stroke is one step back.
  await page.getByRole('button', { name: 'Undo' }).click();
  expect((await saved(page)).model).not.toContain('paint_color');
  await page.getByRole('button', { name: 'Fill' }).click();
  await page.mouse.click(at.x, at.y);
  expect((await saved(page)).model.match(/paint_color="8"/g)).toHaveLength(2);
  await expect(page.getByRole('button', { name: 'Remove filament 2' })).toBeDisabled();
  await page.getByRole('button', { name: 'Slice plate 1' }).click();
  await expect(page.locator('footer output')).toHaveText(/ g/, { timeout: 50_000 });
  await page.getByRole('tab', { name: 'Prepare' }).click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  expect((await saved(page)).model).not.toContain('paint_color');
});

test('asks for supports to be on once they are painted, and turns the view while painting is on', async ({ page }) => {
  await page.getByRole('button', { name: 'Paint', exact: true }).click();
  await page.getByLabel('What to paint').selectOption({ label: 'Supports' });
  const at = await middle(page);
  await page.mouse.click(at.x, at.y);
  await expect(page.getByText('Painted supports print only with supports turned on.')).toBeVisible();
  expect((await saved(page)).model).toContain('paint_supports=');
  // A drag that starts beside the model turns the camera and paints nothing.
  await page.mouse.move(at.x - 350, at.y - 200); await page.mouse.down(); await page.mouse.move(at.x - 250, at.y - 150, { steps: 4 }); await page.mouse.up();
  await shot(page, 'paint-supports');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Painted supports print only with supports turned on.')).toBeHidden();
});

test('cuts an object in two at a height', async ({ page }) => {
  await page.getByRole('button', { name: 'Cut', exact: true }).click();
  await page.getByLabel('Cut position in mm').fill('5');
  await page.getByLabel('Cut position in mm').blur();
  await shot(page, 'cut-before');
  await page.getByRole('toolbar', { name: 'Cut' }).getByRole('button', { name: 'Cut', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Cube top', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cube bottom', exact: true }).first()).toBeVisible();
  await shot(page, 'cut-after');
  await page.getByRole('button', { name: 'Slice plate 1' }).click();
  await expect(page.locator('footer output')).toHaveText(/ g/, { timeout: 50_000 });
});

test('cuts text into the top of an object, and measures it', async ({ page }) => {
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByLabel('Text to add').fill('漢');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('The font has no "漢".')).toBeVisible();
  await page.getByLabel('Text to add').fill('B8');
  await page.getByLabel('Add text as').selectOption({ label: 'Cut into Cube' });
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('.tree').getByRole('button', { name: 'B8', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Measure' }).click();
  const at = await middle(page);
  await page.mouse.click(at.x - 40, at.y); await page.mouse.click(at.x + 40, at.y);
  await expect(page.getByRole('status', { name: 'Measure' })).toHaveText(/^\d+\.\d\d mm \(X/);
  await page.getByRole('button', { name: 'Slice plate 1' }).click();
  await expect(page.locator('footer output')).toHaveText(/ g/, { timeout: 50_000 });
  await shot(page, 'text-cut');
});

test('changes a filament’s own settings, and puts them back', async ({ page }) => {
  await page.getByRole('button', { name: 'Filament 1 settings' }).click();
  await page.getByLabel(/^Flow ratio/).fill('0.9'); await page.getByLabel(/^Flow ratio/).blur();
  await expect(page.getByRole('button', { name: 'Filament 1 settings' })).toHaveText('Edited');
  await shot(page, 'filament');
  expect((await saved(page)).settings['filament_flow_ratio']).toEqual(['0.9']);
  await page.getByRole('button', { name: 'Reset Flow ratio' }).click();
  await expect(page.getByRole('button', { name: 'Filament 1 settings' })).toHaveText('Edit');
  await page.getByRole('button', { name: 'Back to process settings' }).click();
  await expect(page.getByLabel('Process preset')).toBeVisible();
});

test('keeps every tool readable in a narrow window, with the open tool’s own bar below them', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.getByRole('button', { name: 'Paint', exact: true }).click();
  const tools = page.getByRole('toolbar', { name: 'Tools' }), paint = page.getByRole('toolbar', { name: 'Paint' });
  const cut = await tools.locator('button, select').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
  expect(cut).toEqual([]);
  const above = (await tools.boundingBox())!, below = (await paint.boundingBox())!;
  expect(below.y).toBeGreaterThanOrEqual(above.y + above.height);
  await shot(page, 'narrow');
});
