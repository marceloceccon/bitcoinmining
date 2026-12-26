import { expect, test, type Page } from '@playwright/test';

// The 3D twin: the homepage hero and the full-screen /farm route. WebGL runs on
// the software renderer here, so these pass the same on a machine without a GPU.
const SOFTWARE_GL = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
test.use({ launchOptions: { args: SOFTWARE_GL } });

/** Third-party noise that says nothing about our app (same list as smoke.spec.ts). */
const IGNORED_ERRORS = [/\/_vercel\/insights/, /cloudflareinsights\.com/, /tile\.openstreetmap\.org/];

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = `${msg.text()} ${msg.location().url}`;
    if (!IGNORED_ERRORS.some((re) => re.test(text))) errors.push(text);
  });
  page.on('pageerror', (err) => errors.push(err.message));
  return errors;
}

/** A browser that cannot create a WebGL context at all. */
async function withoutWebgl(page: Page) {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => unknown;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      const type = String(args[0]);
      return type.includes('webgl') ? null : original.apply(this, args);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
}

test.beforeEach(async ({ page }) => {
  const octet = () => Math.floor(Math.random() * 256);
  await page.setExtraHTTPHeaders({ 'x-real-ip': `10.${octet()}.${octet()}.${octet()}` });
});

const readout = (page: Page) => page.getByRole('region', { name: 'Engineering readout' });

test('homepage without WebGL keeps the schematic and still shows the to-scale check', async ({ page }) => {
  const errors = collectErrors(page);
  await withoutWebgl(page);
  await page.goto('/');
  await expect(page.getByRole('img', { name: /^Farm schematic/ })).toBeVisible();
  const check = page.getByRole('button', { name: /To-scale check: 1 note/ });
  await expect(check).toBeVisible();
  await check.click();
  await expect(page.getByText('580 A per line on three phases')).toBeVisible();
  await expect(page.getByTestId('hero-twin')).toHaveCount(0);
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('homepage hero draws the farm in 3D on request, and switches back', async ({ page, isMobile }) => {
  const errors = collectErrors(page);
  await page.goto('/?view=3d');
  const twin = page.getByTestId('hero-twin');
  await expect(twin).toHaveAttribute('role', 'img', { timeout: 30_000 });
  await expect(twin).toHaveAttribute('aria-label', /^Farm in 3D, to scale: 100 × Antminer S21 XP in 1 × 20 ft container/);
  await expect(twin.locator('canvas')).toHaveCount(1);
  // The hero takes no pointer input: the page scrolls over it as before.
  await expect(twin.locator('canvas')).toHaveCSS('pointer-events', 'none');
  if (!isMobile) {
    await page.getByRole('group', { name: 'Farm view' }).getByRole('button', { name: 'Schematic' }).click();
    await expect(twin).toHaveCount(0);
    await expect(page.getByRole('img', { name: /^Farm schematic/ })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('/farm draws the farm and fetches nothing but the market snapshot', async ({ page }) => {
  const errors = collectErrors(page);
  const api: string[] = [];
  const external: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.hostname === 'localhost' && url.pathname.startsWith('/api/')) api.push(`${request.method()} ${url.pathname}`);
    if (url.hostname !== 'localhost' && !['data:', 'blob:'].includes(url.protocol) && !IGNORED_ERRORS.some((re) => re.test(request.url()))) external.push(request.url());
  });
  await page.goto('/farm');
  await expect(page.getByRole('heading', { level: 1, name: 'Your farm in 3D, to scale' })).toBeVisible();
  const scene = page.getByTestId('farm-canvas');
  await expect(scene.locator('canvas')).toBeVisible({ timeout: 30_000 });
  await expect(scene).toHaveAttribute('aria-label', /^Farm in 3D, to scale: 100 × Antminer S21 XP/);
  await expect(readout(page)).toContainText('382.73 kW');
  await expect(readout(page)).toContainText('580 A per line');
  await expect(readout(page)).toContainText('To-scale check: 1 note');
  await page.waitForLoadState('networkidle');
  expect([...new Set(api)]).toEqual(['GET /api/network']);
  // Fonts, textures and sky are all generated in the page: the scene loads nothing from elsewhere.
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('/farm edits the same farm as the calculator, and the model flags what does not fit', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/farm');
  await expect(readout(page)).toContainText('1 container');
  await page.getByLabel('Quantity of Antminer S21 XP').fill('250');
  await expect(readout(page)).toContainText('To-scale check: 1 warning, 1 note');
  const finding = readout(page).getByRole('button', { name: /10 miners do not fit their containers/ });
  await finding.click();
  await expect(finding).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('group', { name: 'Housing' }).getByRole('button', { name: 'Racks' }).click();
  await expect(readout(page)).toContainText('rack bays');
  // The calculator shows the farm that was edited here.
  await page.getByRole('link', { name: 'Calculator', exact: true }).first().click();
  await expect(page.getByRole('region', { name: 'Farm summary' })).toContainText('67.50 PH/s');
  expect(errors).toEqual([]);
});

test('/farm clocks: a linked hour, the thermal legend and the forecast through the halving', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/farm?t=12');
  await expect(page.getByTestId('sun-readout')).toContainText('12:00 solar');
  await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Thermal' }).click();
  await expect(page.getByText('Design-day temperatures')).toBeVisible();
  await expect(page.getByText(/Intake 35\.0 °C · Exhaust 50\.0 °C/)).toBeVisible();
  const forecast = page.getByRole('slider', { name: 'Forecast' });
  await expect(page.getByTestId('forecast-readout')).toHaveText('Today');
  await forecast.focus();
  await forecast.press('ArrowRight');
  await expect(page.getByTestId('forecast-readout')).toHaveText(/^[A-Z][a-z]{2} \d{4}/);
  await expect(page.getByTestId('forecast-detail')).toContainText('Subsidy 3.125 BTC');
  await forecast.press('End');
  await expect(page.getByTestId('forecast-detail')).toContainText('Subsidy 1.563 BTC');
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByTestId('forecast-readout')).toHaveText('Today');
  expect(errors).toEqual([]);
});

test('/farm without WebGL falls back to the schematic and keeps the checks', async ({ page }) => {
  const errors = collectErrors(page);
  await withoutWebgl(page);
  await page.goto('/farm');
  await expect(page.getByTestId('farm-fallback')).toBeVisible();
  await expect(page.getByTestId('farm-fallback')).toContainText('could not start WebGL');
  await expect(readout(page)).toContainText('580 A per line on three phases');
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe('reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('/farm draws one still frame and turns the orbit off', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('/farm');
    await expect(page.getByTestId('farm-canvas').locator('canvas')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Orbit' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Play a day' })).toHaveAttribute('aria-pressed', 'false');
    expect(errors).toEqual([]);
  });
});
