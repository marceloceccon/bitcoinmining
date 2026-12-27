import AxeBuilder from '@axe-core/playwright';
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

/**
 * Makes the software renderer report itself as a graphics card, so the paths
 * reserved for real hardware run here too: the hero's own upgrade to 3D, moving
 * frames, shadows and the orbit. It proves they work, not how fast they are.
 */
async function asGraphicsCard(page: Page) {
  await page.addInitScript(() => {
    const original = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (this: WebGL2RenderingContext, name: number) {
      // UNMASKED_RENDERER_WEBGL and RENDERER
      return name === 0x9246 || name === 0x1f01 ? 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060, OpenGL 4.6)' : original.call(this, name);
    } as typeof WebGL2RenderingContext.prototype.getParameter;
  });
}

/** Adds up the page's layout shifts from the first paint on (read with `window.__shift`). */
async function watchLayoutShift(page: Page) {
  await page.addInitScript(() => {
    const state = window as unknown as { __shift: number };
    state.__shift = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) if (!entry.hadRecentInput) state.__shift += entry.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
}

test.beforeEach(async ({ page }) => {
  const octet = () => Math.floor(Math.random() * 256);
  await page.setExtraHTTPHeaders({ 'x-real-ip': `10.${octet()}.${octet()}.${octet()}` });
});

const readout = (page: Page) => page.getByRole('region', { name: 'Engineering readout' });

/**
 * What one frame of the detailed look may cost, per preset, seen from the overview with the containers closed.
 * Counts, not speed: this environment has no graphics card to time. The limits are about one and a half times
 * what was counted when they were set (44 to 53 draw calls; 22,000, 29,000, 32,000 and 83,000 triangles), so
 * they leave room for detail and stop a change that draws each object by itself, or draws what stands behind
 * closed walls. The miners' own budget, for farms of any size, is in tests/twin.models.test.ts.
 */
const FRAME_BUDGET: Record<string, { drawCalls: number; triangles: number }> = {
  'Home Miner': { drawCalls: 90, triangles: 35_000 },
  'Garage Setup': { drawCalls: 90, triangles: 45_000 },
  'Small Farm': { drawCalls: 90, triangles: 50_000 },
  Industrial: { drawCalls: 90, triangles: 125_000 },
};

test('homepage without WebGL keeps the schematic and still shows the to-scale check', async ({ page }) => {
  const errors = collectErrors(page);
  await withoutWebgl(page);
  await page.goto('/');
  await expect(page.getByRole('img', { name: /^Farm schematic/ })).toBeVisible();
  await expect(page.getByText('To-scale check: everything fits')).toBeVisible();
  await expect(page.getByTestId('hero-twin')).toHaveCount(0);
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('homepage offers the way into the full-screen farm as a button under the picture', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/');
  // On a phone the header's links are not shown, so this is the only way in: it has to be seen without hunting
  const open = page.getByRole('link', { name: 'Open the farm in 3D' });
  await expect(open).toBeVisible();
  await expect(open).toBeInViewport();
  const box = (await open.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(32);
  await open.click();
  await expect(page).toHaveURL(/\/farm$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Your farm in 3D, to scale' })).toBeVisible({ timeout: 30_000 });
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
  await expect(readout(page)).toContainText('three-phase, 380/220 V');
  await expect(readout(page)).toContainText('To-scale check: everything fits');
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
  await expect(readout(page)).toContainText('To-scale check: 1 warning');
  const finding = readout(page).getByRole('button', { name: /10 miners do not fit their containers/ });
  await finding.click();
  await expect(finding).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('group', { name: 'Housing' }).getByRole('button', { name: 'Racks' }).click();
  await expect(readout(page)).toContainText('rack bays');
  // The calculator shows the farm that was edited here.
  await page.getByRole('link', { name: 'Calculator', exact: true }).first().click();
  // Leaving the 3D page while other workers also render WebGL in software can take longer than the default wait
  await expect(page.getByRole('region', { name: 'Farm summary' })).toContainText('67.50 PH/s', { timeout: 30_000 });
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

test('/farm opens on the hour, view and camera position its link names', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/farm?t=12&view=thermal&cam=inside');
  await expect(page.getByTestId('sun-readout')).toContainText('12:00 solar');
  await expect(page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Thermal' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Design-day temperatures')).toBeVisible();
  // Inside the container the camera looks away from the grid pole, so its label is off screen;
  // from the overview it is in the picture. A label is shown only while its point is in view.
  await expect(page.getByTestId('farm-canvas').locator('canvas')).toBeVisible({ timeout: 30_000 });
  const grid = page.locator('[data-label="grid"]');
  await expect(page.locator('[data-label="housing"]')).toBeVisible({ timeout: 30_000 });
  await expect(grid).toBeHidden();
  await page.getByRole('group', { name: 'Camera position' }).getByRole('button', { name: 'Overview' }).click();
  await expect(grid).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

test('/farm without WebGL falls back to the schematic and keeps the checks', async ({ page }) => {
  const errors = collectErrors(page);
  await withoutWebgl(page);
  await page.goto('/farm');
  await expect(page.getByTestId('farm-fallback')).toBeVisible();
  await expect(page.getByTestId('farm-fallback')).toContainText('could not start WebGL');
  await expect(readout(page)).toContainText('580 A per line');
  await expect(page.locator('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe('with a graphics card', () => {
  test('homepage hero becomes 3D by itself on a wide screen and moves nothing on the page', async ({ page, isMobile }) => {
    const errors = collectErrors(page);
    await asGraphicsCard(page);
    await watchLayoutShift(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const twin = page.getByTestId('hero-twin');
    if (isMobile) {
      // Small screens keep the schematic unless 3D is asked for
      await page.waitForTimeout(4000);
      await expect(twin).toHaveCount(0);
      await expect(page.getByRole('img', { name: /^Farm schematic/ })).toBeVisible();
    } else {
      await expect(twin).toHaveAttribute('role', 'img', { timeout: 30_000 });
      await expect(page.getByText('Live farm · to scale')).toBeVisible();
      // The schematic under it leaves the page once the 3D view has faded in
      await expect(page.getByRole('img', { name: /^Farm schematic/ })).toHaveCount(0);
      // The check above passes when the fade starts, not when it ends: the schematic is marked aria-hidden
      // from that moment, so a role query stops finding it. Scanned part-way through the fade, the labels
      // are see-through and read as low contrast. Wait for the fade to end, then scan what stays on screen.
      await expect(twin).toHaveCSS('opacity', '1');
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`)).toEqual([]);
    }
    expect(await page.evaluate(() => (window as unknown as { __shift: number }).__shift)).toBeLessThan(0.02);
    expect(errors).toEqual([]);
  });

  test('/farm keeps moving: the orbit turns the camera until it is switched off', async ({ page, isMobile }) => {
    test.skip(isMobile, 'small screens get the held frame');
    const errors = collectErrors(page);
    await asGraphicsCard(page);
    // The plain drawing: this test is about the orbit, and software frames of the detailed look come several times slower.
    await page.goto('/farm?t=15.5&look=flat');
    const canvas = page.getByTestId('farm-canvas').locator('canvas');
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    const orbit = page.getByRole('button', { name: 'Orbit' });
    await expect(orbit).toBeEnabled();
    await expect(orbit).toHaveAttribute('aria-pressed', 'true');
    // Fans and particles move in any case, so the picture proves nothing about the camera.
    // A label sits on a fixed point of the site: it moves on screen only when the camera does.
    const label = page.locator('[data-label="grid"]');
    await expect(label).toBeVisible({ timeout: 30_000 });
    const left = async () => (await label.boundingBox())!.x;
    const drift = async (ms: number) => {
      const from = await left();
      await page.waitForTimeout(ms);
      return Math.abs((await left()) - from);
    };
    // Software frames are slow, so the turn per second is small here: ask only that it keeps turning
    await expect.poll(() => drift(1200), { message: 'orbit on', timeout: 20_000 }).toBeGreaterThan(0.3);
    await orbit.click();
    await expect(orbit).toHaveAttribute('aria-pressed', 'false');
    // The camera eases to rest, then stays exactly where it is
    await expect.poll(() => drift(1200), { message: 'orbit off', timeout: 20_000 }).toBe(0);
    // Shadows are switched with the view: both ways must rebuild the scene without an error
    const views = page.getByRole('group', { name: 'View' });
    await views.getByRole('button', { name: 'Thermal' }).click();
    await expect(page.getByText('Design-day temperatures')).toBeVisible();
    await views.getByRole('button', { name: 'Site', exact: true }).click();
    await page.waitForTimeout(800);
    expect(errors).toEqual([]);
  });

  test.describe('detailed look in motion', () => {
    // The smallest window that still counts as a wide screen: software frames of this look are slow, and fewer
    // pixels keep this test from starving the ones that run beside it.
    test.use({ viewport: { width: 1024, height: 640 } });

    test('/farm in the detailed look keeps drawing: air and fans move, and nothing is logged as an error', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'the 3D look does not follow the page theme, and small screens keep the plain drawing: one project is enough');
      // Software frames of this look take a few tenths of a second each; the limits here are for that, not for a real card.
      test.setTimeout(120_000);
      const errors = collectErrors(page);
      await asGraphicsCard(page);
      await page.goto('/farm?t=14');
      const canvas = page.getByTestId('farm-canvas').locator('canvas');
      await expect(canvas).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Cutaway' })).toHaveAttribute('aria-pressed', 'false', { timeout: 30_000 });
      await expect(canvas).toHaveAttribute('data-draw-calls', /^\d+$/, { timeout: 60_000 });
      await page.getByRole('button', { name: 'Orbit' }).click();
      await page.getByRole('button', { name: 'Labels' }).click();
      // With the camera at rest, only what moves by itself changes the picture.
      let last = await canvas.screenshot({ timeout: 60_000 });
      await expect
        .poll(
          async () => {
            await page.waitForTimeout(1500);
            const next = await canvas.screenshot({ timeout: 60_000 });
            const moved = !next.equals(last);
            last = next;
            return moved;
          },
          { message: 'frames keep coming', timeout: 60_000 },
        )
        .toBe(true);
      expect(errors).toEqual([]);
    });

    // One test per preset: a report takes twenty software frames, and four presets in one test came within
    // seconds of its limit on CI. Apart, each has room, and they can run side by side.
    for (const [preset, budget] of Object.entries(FRAME_BUDGET)) {
      test(`/farm in the detailed look keeps ${preset} inside its frame budget`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== 'desktop', 'the 3D look does not follow the page theme, and small screens keep the plain drawing: one project is enough');
        test.setTimeout(240_000);
        const errors = collectErrors(page);
        await asGraphicsCard(page);
        await page.goto('/farm?t=14');
        const canvas = page.getByTestId('farm-canvas').locator('canvas');
        await expect(canvas).toBeVisible({ timeout: 30_000 });
        await expect(page.getByRole('button', { name: 'Cutaway' })).toHaveAttribute('aria-pressed', 'false', { timeout: 30_000 });
        await page.getByRole('button', { name: 'Orbit' }).click();
        await page.getByRole('button', { name: preset, exact: true }).click();
        // The canvas reports a frame's cost every twentieth frame. The second report after a change is a frame of
        // the farm now on screen with its shadows already drawn: the frame that repeats, and so the one that sets the pace.
        for (let report = 0; report < 2; report += 1) {
          await canvas.evaluate((element) => element.removeAttribute('data-draw-calls'));
          await expect(canvas).toHaveAttribute('data-draw-calls', /^\d+$/, { timeout: 90_000 });
        }
        const drawCalls = Number(await canvas.getAttribute('data-draw-calls'));
        const triangles = Number(await canvas.getAttribute('data-triangles'));
        testInfo.annotations.push({ type: 'frame cost', description: `${drawCalls} draw calls, ${triangles} triangles` });
        expect(drawCalls, 'draw calls').toBeLessThanOrEqual(budget.drawCalls);
        expect(triangles, 'triangles').toBeLessThanOrEqual(budget.triangles);
        expect(errors).toEqual([]);
      });
    }
  });

  test.describe('detailed look', () => {
    // Held frames: what is checked here is which drawing is chosen and what the controls do, not motion.
    // The detailed look is several times dearer per frame than the plain one, and software frames are slow already.
    test.use({ contextOptions: { reducedMotion: 'reduce' }, viewport: { width: 1024, height: 640 } });

    test('/farm draws the detailed look: going inside opens the container, the analysis views stay plain', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'the 3D look does not follow the page theme, and small screens keep the plain drawing: one project is enough');
      test.setTimeout(90_000);
      const errors = collectErrors(page);
      await asGraphicsCard(page);
      await page.goto('/farm?t=14');
      await expect(page.getByTestId('farm-canvas').locator('canvas')).toBeVisible({ timeout: 30_000 });
      // Only the detailed container has a wall to open, so the button's presence says which drawing is on screen.
      const cutaway = page.getByRole('button', { name: 'Cutaway' });
      await expect(cutaway).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 });
      const cameras = page.getByRole('group', { name: 'Camera position' });
      await cameras.getByRole('button', { name: 'Inside' }).click();
      await expect(cutaway).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
      await cutaway.click();
      await expect(cutaway).toHaveAttribute('aria-pressed', 'false', { timeout: 15_000 });
      await cameras.getByRole('button', { name: 'Overview' }).click();
      await cutaway.click();
      await expect(cutaway).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
      const views = page.getByRole('group', { name: 'View' });
      await views.getByRole('button', { name: 'Thermal' }).click();
      await expect(page.getByText('Design-day temperatures')).toBeVisible({ timeout: 15_000 });
      await expect(cutaway).toHaveCount(0);
      await views.getByRole('button', { name: 'Site', exact: true }).click();
      await expect(cutaway).toHaveAttribute('aria-pressed', 'true', { timeout: 15_000 });
      // A rack farm has no container to open.
      await page.getByRole('button', { name: 'Garage Setup', exact: true }).click();
      await expect(readout(page)).toContainText('1 rack bay', { timeout: 15_000 });
      await expect(cutaway).toHaveCount(0);
      await page.waitForTimeout(800);
      expect(errors).toEqual([]);
    });

    test('/farm fetches its yard props from this site, and only for the detailed look', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'the 3D look does not follow the page theme, and small screens keep the plain drawing: one project is enough');
      test.setTimeout(90_000);
      const errors = collectErrors(page);
      const props: string[] = [];
      const external: string[] = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (url.pathname.startsWith('/twin/props/')) props.push(`${url.hostname}${url.pathname}`);
        if (url.hostname !== 'localhost' && !['data:', 'blob:'].includes(url.protocol) && !IGNORED_ERRORS.some((re) => re.test(request.url()))) external.push(request.url());
      });
      await asGraphicsCard(page);
      // The plain drawing has no props, so it fetches none.
      await page.goto('/farm?t=14&look=flat');
      await expect(page.getByTestId('farm-canvas').locator('canvas')).toBeVisible({ timeout: 30_000 });
      await page.waitForLoadState('networkidle');
      expect(props).toEqual([]);
      // The detailed look fetches each model once, from this site, and nothing from anywhere else.
      await page.goto('/farm?t=14');
      await expect(page.getByRole('button', { name: 'Cutaway' })).toHaveAttribute('aria-pressed', 'false', { timeout: 30_000 });
      await expect.poll(() => [...new Set(props)].sort(), { timeout: 30_000 }).toEqual([
        'localhost/twin/props/barrier_fence_metal_a02.glb',
        'localhost/twin/props/crate_plywood_a04.glb',
        'localhost/twin/props/pallet_a01.glb',
      ]);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1500);
      expect(props).toHaveLength(3);
      expect(external).toEqual([]);
      expect(errors).toEqual([]);
    });

    test('/farm draws the thermal, airflow and power views the same whichever look the site view has', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'the 3D look does not follow the page theme, and small screens keep the plain drawing: one project is enough');
      test.setTimeout(180_000);
      const errors = collectErrors(page);
      await asGraphicsCard(page);
      // In these views a colour is a reading (a temperature, a flow), so nothing of the detailed look may reach them.
      // Both pictures come from this run and this machine, so the comparison holds wherever the suite runs.
      const held = async (view: string, look: string) => {
        await page.goto(`/farm?t=14&view=${view}&look=${look}`);
        const canvas = page.getByTestId('farm-canvas').locator('canvas');
        await expect(canvas).toBeVisible({ timeout: 30_000 });
        // The panels over the picture fill in a moment after the canvas appears; a first pair of equal shots taken
        // before that would pass for rest.
        await page.waitForTimeout(1500);
        let last = await canvas.screenshot({ timeout: 30_000 });
        await expect
          .poll(
            async () => {
              await page.waitForTimeout(1200);
              const next = await canvas.screenshot({ timeout: 30_000 });
              const same = next.equals(last);
              last = next;
              return same;
            },
            { message: `the ${view} view comes to rest`, timeout: 30_000 },
          )
          .toBe(true);
        return last;
      };
      for (const view of ['thermal', 'airflow', 'power']) {
        const detailed = await held(view, 'real');
        const plain = await held(view, 'flat');
        expect(detailed.equals(plain), `${view} view, detailed look against plain`).toBe(true);
      }
      expect(errors).toEqual([]);
    });

    test('/farm?look=flat keeps the plain drawing on a graphics card, and a link can open the cutaway', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'desktop', 'the 3D look does not follow the page theme, and small screens keep the plain drawing: one project is enough');
      test.setTimeout(90_000);
      const errors = collectErrors(page);
      await asGraphicsCard(page);
      await page.goto('/farm?t=14&look=flat');
      await expect(page.getByTestId('farm-canvas').locator('canvas')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('button', { name: 'Labels' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Cutaway' })).toHaveCount(0);
      await page.goto('/farm?t=14&cut=1');
      await expect(page.getByRole('button', { name: 'Cutaway' })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
      expect(errors).toEqual([]);
    });
  });
});

test('/farm under software rendering keeps the plain drawing unless the link asks for the detailed one', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto('/farm?t=14');
  await expect(page.getByTestId('farm-canvas').locator('canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Labels' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cutaway' })).toHaveCount(0);
  await page.goto('/farm?t=14&look=real');
  await expect(page.getByRole('button', { name: 'Cutaway' })).toHaveAttribute('aria-pressed', 'false', { timeout: 30_000 });
  await expect(page.getByTestId('farm-canvas').locator('canvas')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(800);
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

  test('/farm redraws the held frame for a camera position, a drag and a view', async ({ page, isMobile }) => {
    const errors = collectErrors(page);
    await page.goto('/farm?t=12');
    const canvas = page.getByTestId('farm-canvas').locator('canvas');
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await expect(canvas).toHaveAttribute('data-draw-calls', /^\d+$/, { timeout: 30_000 });
    await page.waitForTimeout(1500);
    let last = await canvas.screenshot();
    const changed = async () => {
      await page.waitForTimeout(1200);
      const next = await canvas.screenshot();
      const moved = !next.equals(last);
      last = next;
      return moved;
    };
    await page.getByRole('group', { name: 'Camera position' }).getByRole('button', { name: 'Plan' }).click();
    expect(await changed(), 'camera position').toBe(true);
    if (!isMobile) {
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.45);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 140, box.y + box.height * 0.4, { steps: 8 });
      await page.mouse.up();
      expect(await changed(), 'drag').toBe(true);
    }
    await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Thermal' }).click();
    expect(await changed(), 'view').toBe(true);
    expect(errors).toEqual([]);
  });
});
