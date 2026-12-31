import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { fakeApi } from './fake-api.js';

const axeSource = readFileSync('node_modules/axe-core/axe.min.js', 'utf8');

/** No accessibility violations, and nothing wider than the window. */
async function checkScreen(page, name) {
  const { violations, overflow } = await page.evaluate(
    async ([source]) => {
      if (!window.axe) (0, eval)(source);
      const result = await window.axe.run(document, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
      });
      return {
        violations: result.violations.map(
          (v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 120)).join(' | ')}`
        ),
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    },
    [axeSource]
  );
  expect.soft(violations, `${name}: accessibility`).toEqual([]);
  expect.soft(overflow, `${name}: sideways scrolling`).toBeLessThanOrEqual(0);
  if (process.env.SHOTS)
    await page.screenshot({
      path: `${process.env.SHOTS}/${test.info().project.name}${name}.png`,
      fullPage: true,
    });
}

for (const colorScheme of ['light', 'dark'])
  for (const [size, viewport] of Object.entries({
    phone: { width: 375, height: 700 },
    desktop: { width: 1280, height: 800 },
  }))
    test.describe(`${colorScheme}, ${size}`, () => {
      test.use({ colorScheme, viewport, reducedMotion: 'reduce' });

      test('the whole journey works on every screen', async ({ page }) => {
        const errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        const state = await fakeApi(page);
        const check = (name) => checkScreen(page, `${colorScheme}-${size}-${name}`);
        const click = (name) => page.getByRole('button', { name }).click();
        const title = (name) => expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await click(/^Run/);
        await expect(page.getByRole('table').first()).toBeVisible();
        await check('1-arena');

        await click(/Teach your own/);
        await page.getByLabel('Project name').fill('Robot');
        await check('2-project');
        await click(/Let's go/);
        await expect(page.getByText('Free some space.')).toBeVisible();
        await check('3-ready');
        await click(/Continue anyway/);

        await title("Let's record!");
        await click('Start recording');
        await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible();
        await page.waitForTimeout(600);
        await click('Stop recording');
        await expect(page.getByText('Great recording!')).toBeVisible();
        // The browser must send plain WAV: that is what the trainer can read.
        expect(state.uploads[0].toString('latin1')).toContain('RIFF');
        await check('4-record');

        await click(/Next: Check/);
        await expect(page.getByLabel('Words for recording 1')).toHaveValue(
          'The big red bus goes fast.'
        );
        await check('5-check');
        await click(/Next: Teach/);
        await click(/^Teach it/);
        await expect(page.getByRole('progressbar', { name: /smart/i })).toHaveAttribute(
          'aria-valuenow',
          '90'
        );
        await check('6-teach');
        await click(/Next: Try/);

        await title('Try it!');
        await click('Start recording');
        await page.waitForTimeout(400);
        await click('Stop recording');
        await expect(page.getByText('the big red bus', { exact: true })).toBeVisible();
        expect(state.tried).toMatch(/name="run_id"\r\n\r\n1\r\n/);
        await click(/computer/);
        await expect(page.getByText(/a-rather-long-folder-name/)).toBeVisible();
        await check('7-try');

        await click('Help and settings');
        await page.getByLabel(/technical details/).check();
        await check('8-help');
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog')).toBeHidden();
        await check('9-try-advanced');
        await click(/^(3 |✓ ?)?Teach$/);
        await expect(page.getByRole('img', { name: /./ }).last()).toBeVisible();
        await check('10-teach-advanced');

        expect(errors).toEqual([]);
        expect(state.unknown).toEqual([]);
      });
    });

test('the whole first step can be done with the keyboard alone', async ({ page }) => {
  await fakeApi(page);
  await page.goto('/');
  const reach = async (name) => {
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const focused = page.locator(':focus');
      if (
        (await focused.count()) &&
        name.test((await focused.innerText()) || (await focused.getAttribute('aria-label')) || '')
      )
        return;
    }
    throw new Error(`Tab never reached ${name}`);
  };
  await reach(/Teach your own/);
  await page.keyboard.press('Enter');
  await page.getByLabel('Project name').focus();
  await page.keyboard.type('Robot');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  await reach(/Continue anyway/);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: "Let's record!" })).toBeFocused();
});
