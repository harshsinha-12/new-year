import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
const publicBase = 'http://127.0.0.1:4174';
const creatorBase = 'http://127.0.0.1:4173';
async function login(page) {
  await page.goto(creatorBase);
  await page.getByLabel('Username', { exact: true }).fill('local-test-owner');
  await page.getByLabel('Password', { exact: true }).fill('local-test-password-only-2027');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByLabel('To', { exact: true })).toBeVisible();
}
async function makeWish(page, to, from) {
  await page.getByLabel('To', { exact: true }).fill(to);
  await page.getByLabel('From', { exact: true }).fill(from);
  await page.getByLabel('From', { exact: true }).press('Enter');
  await expect(page.getByRole('button', { name: 'Copy wish link' })).toBeEnabled();
}
async function copyWish(page) {
  await page.getByRole('button', { name: 'Copy wish link' }).click();
  await expect(page.getByRole('button', { name: 'Link copied' })).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}
async function noOverflow(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}
async function assertMetadata(page, to, from) {
  const response = await page.request.get(page.url());
  const html = await response.text();
  expect(html).toContain(`Happy New Year, ${to}! From ${from}`);
  const imageURL = html.match(/property="og:image" content="([^"]+)"/)[1].replaceAll('&amp;', '&');
  const image = await page.request.get(imageURL);
  expect(image.headers()['content-type']).toBe('image/png');
  const bytes = await image.body();
  expect(bytes.readUInt32BE(16)).toBe(1200);
  expect(bytes.readUInt32BE(20)).toBe(630);
  return { imageURL, bytes };
}

test('public: make and copy a wish, open it and make a second wish without sign-in', async ({ page }, info) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(publicBase);
  await expect(page.getByRole('button', { name: 'Copy wish link' })).toBeDisabled();
  await makeWish(page, 'Harsh', 'Santosh');
  const first = await copyWish(page);
  expect(new URL(first).pathname).toBe('/');
  expect(new URL(first).searchParams.get('to')).toBe('Harsh');
  expect(new URL(first).searchParams.get('from')).toBe('Santosh');
  await page.goto(first);
  await expect(page.locator('#recipient')).toHaveText('Harsh.');
  await expect(page.locator('#sender')).toHaveText('From Santosh');
  await expect(page.getByRole('form')).toBeVisible();
  await expect(page.getByText('Sign out')).toHaveCount(0);
  await expect(page.getByText('Sign in')).toHaveCount(0);
  await assertMetadata(page, 'Harsh', 'Santosh');
  await page.getByLabel('To', { exact: true }).fill('Zoë & हर्ष + 李明');
  await expect(page.getByRole('button', { name: 'Copy wish link' })).toBeDisabled();
  await expect(page.locator('#recipient')).toHaveText('Zoë & हर्ष + 李明.');
  await page.getByLabel('From', { exact: true }).fill('Ava Rose');
  await page.getByLabel('From', { exact: true }).press('Enter');
  const second = await copyWish(page);
  expect(second).not.toBe(first);
  await page.goto(second);
  await expect(page.locator('#recipient')).toHaveText('Zoë & हर्ष + 李明.');
  await expect(page.locator('#sender')).toHaveText('From Ava Rose');
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('Zoë & हर्ष + 李明');
  const formBox = await page.locator('#wish-form').boundingBox();
  const copyBox = await page.getByRole('button', { name: 'Copy wish link' }).boundingBox();
  expect(copyBox.y).toBeGreaterThan(formBox.y);
  expect(copyBox.y + copyBox.height).toBeLessThanOrEqual(formBox.y + formBox.height);
  await expect(page.getByRole('link', { name: 'by Harsh' })).toHaveAttribute('href', 'https://www.harshsinha.dev/');
  await noOverflow(page);
  await page.screenshot({ path: join(tmpdir(), `new-year-public-${info.project.name}.png`), fullPage: true, animations: 'disabled' });
  expect(errors).toEqual([]);
});

test('personal: password owner makes and copies link; fresh signed-out context has greeting only', async ({ page, browser }, info) => {
  await page.goto(creatorBase);
  await expect(page.getByRole('link', { name: 'Sign in with your provider' })).toHaveCount(0);
  await page.getByLabel('Username', { exact: true }).fill('local-test-owner');
  await page.getByLabel('Password', { exact: true }).fill('wrong-test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Username or password was not accepted.');
  await expect(page.getByLabel('To', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('');
  await login(page);
  await makeWish(page, 'Santosh', 'Harsh');
  const personalURL = await copyWish(page);
  expect(new URL(personalURL).pathname).toMatch(/^\/w\/v2\//);
  await page.screenshot({ path: join(tmpdir(), `new-year-studio-${info.project.name}.png`), fullPage: true, animations: 'disabled' });
  const fresh = await browser.newContext({ viewport: info.project.use.viewport, isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch });
  const recipient = await fresh.newPage();
  expect(await fresh.cookies()).toHaveLength(0);
  await recipient.goto(personalURL);
  await expect(recipient.locator('#recipient')).toHaveText('Santosh.');
  await expect(recipient.locator('#sender')).toHaveText('From Harsh');
  await expect(recipient.getByRole('textbox')).toHaveCount(0);
  await expect(recipient.locator('.wordmark svg.brand-star')).toHaveCount(1);
  await expect(recipient.locator('.wish-message')).toContainText('belly laughs, big hugs');
  for (const [selector, name] of [['.bear-paw', 'bear-wave'], ['.bear-eyes', 'bear-blink']]) {
    expect(await recipient.locator(selector).evaluate(element => getComputedStyle(element).animationName)).toBe(name);
  }
  await expect(recipient.getByText(/Make a wish|Make someone|Copy wish link/i)).toHaveCount(0);
  await recipient.emulateMedia({ reducedMotion: 'reduce' });
  for (const selector of ['.bear', '.bear-paw', '.bear-eyes', '.wish-star', '.sky-stars', '.flame', '.postcard']) {
    expect(await recipient.locator(selector).evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  }
  await expect(recipient.getByRole('button')).toHaveCount(0);
  await expect(recipient.locator('form')).toHaveCount(0);
  await expect(recipient.getByRole('link')).toHaveCount(1);
  await expect(recipient.getByRole('link', { name: 'by Harsh' })).toHaveAttribute('href', 'https://www.harshsinha.dev/');
  const { bytes } = await assertMetadata(recipient, 'Santosh', 'Harsh');
  await import('node:fs/promises').then(fs => fs.writeFile(join(tmpdir(), `new-year-og-${info.project.name}.png`), bytes));
  await recipient.screenshot({ path: join(tmpdir(), `new-year-personal-${info.project.name}.png`), fullPage: true, animations: 'disabled' });
  await noOverflow(recipient);
  const unauthenticated = await fresh.request.post(`${creatorBase}/api/wishes`, { headers: { Origin: creatorBase }, data: { to: 'Other', from: 'Other' } });
  expect(unauthenticated.status()).toBe(401);
  const changed = await fresh.request.get(personalURL.replace('from=Harsh', 'from=Other'));
  expect(changed.status()).toBe(404);
  const changedTo = await fresh.request.get(personalURL.replace('to=Santosh', 'to=Other'));
  expect(changedTo.status()).toBe(404);
  await fresh.close();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Username', { exact: true })).toBeVisible();
});

test('validation, history, manual clipboard fallback and long Unicode names', async ({ page }) => {
  await page.goto(publicBase);
  await page.getByRole('button', { name: 'Make a wish', exact: true }).click();
  await expect(page.getByLabel('To', { exact: true })).toBeFocused();
  await expect(page.locator('#form-message')).toContainText('To:');
  await makeWish(page, 'Ava Rose', '李明');
  await makeWish(page, 'A+B', 'हर्ष');
  await page.goBack();
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('Ava Rose');
  await expect(page.locator('#sender')).toHaveText('From 李明');
  await page.goForward();
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('A+B');
  await page.reload();
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('हर्ष');
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => { throw new Error('Test clipboard denied'); } } }));
  await page.getByRole('button', { name: 'Copy wish link' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByLabel('Your wish link')).toHaveValue(page.url());
  await expect(page.getByLabel('Your wish link')).toBeFocused();
  await page.keyboard.press('Escape');
  await makeWish(page, '李'.repeat(80), '✨'.repeat(80));
  await noOverflow(page);
  await page.getByLabel('From', { exact: true }).fill('x'.repeat(81));
  await page.getByLabel('From', { exact: true }).press('Enter');
  await expect(page.locator('#form-message')).toContainText('From:');
  await expect(page.getByRole('button', { name: 'Copy wish link' })).toBeDisabled();
  await page.getByRole('button', { name: 'Start fresh' }).click();
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('');
});

test('scene animates gently, stops for reduced motion and has a focusable credit', async ({ page }) => {
  await page.goto(`${publicBase}/?to=Harsh&from=Santosh`);
  const moving = await page.locator('.bear').evaluate(el => ({ name: getComputedStyle(el).animationName, transform: getComputedStyle(el).transform }));
  expect(moving.name).toBe('bear-breathe');
  await expect.poll(() => page.locator('.bear').evaluate(el => getComputedStyle(el).transform)).not.toBe(moving.transform);
  for (const [selector, name] of [['.wish-star', 'star-sway'], ['.sky-stars', 'twinkle'], ['.flame', 'flicker']]) {
    expect(await page.locator(selector).evaluate(el => getComputedStyle(el).animationName)).toBe(name);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const selector of ['.bear', '.bear-paw', '.bear-eyes', '.wish-star', '.sky-stars', '.flame', '.postcard']) {
    expect(await page.locator(selector).evaluate(el => getComputedStyle(el).animationName)).toBe('none');
  }
  await makeWish(page, 'Harsh', 'Santosh');
  await expect(page.locator('#confetti i')).toHaveCount(0);
  await page.getByRole('link', { name: 'by Harsh' }).focus();
  const focus = await page.getByRole('link', { name: 'by Harsh' }).evaluate(el => ({ visible: el.matches(':focus-visible'), width: getComputedStyle(el).outlineWidth }));
  expect(focus.visible).toBe(true);
  expect(focus.width).not.toBe('0px');
});

test('studio discards a pending link response after names are edited', async ({ page }) => {
  await login(page);
  let release;
  let arrived;
  const pending = new Promise(resolve => { release = resolve; });
  const requested = new Promise(resolve => { arrived = resolve; });
  await page.route('**/api/wishes', async route => {
    const response = await route.fetch();
    arrived();
    await pending;
    await route.fulfill({ response });
  }, { times: 1 });
  await page.getByLabel('To', { exact: true }).fill('Original recipient');
  await page.getByLabel('From', { exact: true }).fill('Original sender');
  await page.getByLabel('From', { exact: true }).press('Enter');
  await requested;
  await page.getByLabel('To', { exact: true }).fill('New recipient');
  await page.getByLabel('From', { exact: true }).fill('New sender');
  const completed = page.waitForResponse(response => response.url().endsWith('/api/wishes'));
  release();
  await completed;
  await expect(page.getByRole('button', { name: 'Copy wish link' })).toBeDisabled();
  await expect(page.locator('#form-message')).toHaveText('Names updated. Make a wish to refresh your link.');
  await expect(page.locator('#recipient')).toHaveText('New recipient.');
  await expect(page.locator('#sender')).toHaveText('From New sender');
  await page.getByLabel('From', { exact: true }).press('Enter');
  const link = await copyWish(page);
  expect(new URL(link).searchParams.get('to')).toBe('New recipient');
  expect(new URL(link).searchParams.get('from')).toBe('New sender');
});
