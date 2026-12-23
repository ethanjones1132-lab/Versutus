import { expect, test } from '@playwright/test';

import { expectShowcaseRoster, openShowcase } from './showcase';

/**
 * The 390 px showcase suite (VS-082, spec §4).
 *
 * Structural checks cover navigation and state changes alongside the
 * screenshot baselines.
 */

test.describe('showcase at 390 px', () => {
  test('roster', async ({ page }) => {
    await openShowcase(page, '/chat');
    await expectShowcaseRoster(page);

    // The showcase carries one Bot per runtime, so the backend chips exist.
    for (const label of ['Hermes', 'OpenCode', 'Claude Code', 'Codex']) {
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
    }

    // The two header controls are one size: same box, same tap target. A gear
    // drawn at a different size from the menu is the kind of slop that reads as
    // "two different apps" (spec §4, fix 5).
    const menu = await page.getByRole('button', { name: 'Open navigation menu' }).boundingBox();
    const overflow = await page.getByRole('button', { name: 'Chat options' }).boundingBox();
    expect(menu).not.toBeNull();
    expect(overflow).not.toBeNull();
    expect(menu!.width).toBe(overflow!.width);
    expect(menu!.height).toBe(overflow!.height);
    expect(menu!.width).toBeGreaterThanOrEqual(40);

    await expect(page).toHaveScreenshot('roster.png');
  });

  test('settings: a switch reads as a control when it is off', async ({ page }) => {
    await openShowcase(page, '/chat');
    await expectShowcaseRoster(page);
    await page.getByRole('button', { name: 'Open navigation menu' }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).first().click();

    // The showcase Gate is not synced, so the pref switch is drawn disabled —
    // the off track is what this screenshot is for (the token test pins the
    // 3:1 ratio for off, on and disabled alike).
    const toggle = page.getByRole('switch').first();
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();
    await expect(page).toHaveScreenshot('settings-switch-off.png');
  });

  test('first run: onboarding', async ({ page }) => {
    await openShowcase(page, '/onboarding');
    await expect(page.getByText('Connect your PC').first()).toBeVisible();
    await expect(page.getByPlaceholder('my-pc.tailnet.ts.net')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Set up the Gate', exact: true })).toHaveAttribute('aria-expanded', 'false');
    await expect(page.getByRole('link', { name: 'Open the Versutus Gate setup guide' })).not.toBeVisible();
    await expect(page).toHaveScreenshot('first-run.png');
    await page.getByRole('button', { name: 'Set up the Gate', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Set up the Gate', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('link', { name: 'Open the Versutus Gate setup guide' })).toBeVisible();
  });

  test('tools: the terminal leads and a Gate without command support explains the limit', async ({ page }) => {
    await openShowcase(page, '/terminal');
    const terminal = page.getByText('Terminal', { exact: true });
    const deck = page.getByText('Your buttons', { exact: true });
    await expect(terminal).toBeVisible();
    await expect(deck).toBeVisible();
    expect((await terminal.boundingBox())!.y).toBeLessThan((await deck.boundingBox())!.y);
    await expect(page.getByText('Update the Gate to run commands.')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'New button' })).toHaveCount(0);
    await expect(page.getByTestId('segment-rpc')).toHaveCount(0);
  });

  test('tools: the file browser returns to the Workbench', async ({ page }) => {
    await openShowcase(page, '/terminal');
    await page.getByRole('button', { name: 'Browse', exact: true }).click();
    await page.getByRole('button', { name: 'Back to Tools', exact: true }).click();
    await expect(page.getByRole('button', { name: 'New file', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Spend' })).toBeVisible();
  });

  test('activity: Today keeps decisions above scoped history', async ({ page }) => {
    await openShowcase(page, '/activity');

    await expect(page.getByText('Needs you', { exact: true })).toBeVisible();
    await expect(page.getByText('In progress', { exact: true })).toBeVisible();
    await expect(page.getByText(/Since midnight/).first()).toBeVisible();
    await expect(page.getByText('Your decisions', { exact: true })).not.toBeVisible();
    await expect(page.getByText('Gateways', { exact: true })).not.toBeVisible();

    await expect(page).toHaveScreenshot('activity.png');
  });

  test('bot chat: the header gains a surface once the thread scrolls under it', async ({ page }) => {
    await openShowcase(page, '/chat');
    await expectShowcaseRoster(page);

    await page.getByRole('button', { name: 'Aria, Chief of staff' }).click();
    await expect(page.getByText('Brief me on overnight activity across the fleet.').first()).toBeVisible();

    // A thread opens at its newest message, so "flat" is the top of the thread.
    const header = page.getByTestId('chat-header');
    await scrollThread(page, -1);
    await expect.poll(() => backgroundOf(header)).toBe('rgba(0, 0, 0, 0)');
    await expect(page).toHaveScreenshot('bot-chat-top.png');

    await scrollThread(page, 1);
    await expect.poll(() => backgroundOf(header)).not.toBe('rgba(0, 0, 0, 0)');
    await expect(page).toHaveScreenshot('bot-chat-scrolled.png');
  });
});

async function backgroundOf(locator: import('@playwright/test').Locator): Promise<string> {
  return locator.evaluate((node) => getComputedStyle(node as HTMLElement).backgroundColor);
}

async function scrollThread(page: import('@playwright/test').Page, direction: 1 | -1): Promise<void> {
  await page.mouse.move(195, 600);
  for (let i = 0; i < 10; i += 1) await page.mouse.wheel(0, direction * 500);
  await page.waitForTimeout(400);
}
