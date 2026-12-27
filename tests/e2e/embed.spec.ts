import { expect, test, type Frame, type Page } from '@playwright/test';

/** Serves the test-only host page (path relative to the repo root) from the preview origin, so it never ships in dist. */
async function openHost(page: Page, query: Record<string, string> = {}): Promise<void> {
  await page.route('**/__host.html*', (route) => route.fulfill({ contentType: 'text/html', path: 'tests/e2e/host.html' }));
  await page.goto(`/blog/__host.html?${new URLSearchParams(query)}`);
}

async function embedFrame(page: Page): Promise<Frame> {
  const handle = await page.locator('#embed').elementHandle();
  const frame = await handle!.contentFrame();
  await frame!.getByTestId('app-root').waitFor();
  return frame!;
}

const storyMs = async (frame: Frame | Page, scope?: string): Promise<number> => {
  const loc = scope ? frame.locator(scope).getByTestId('clock-time') : frame.getByTestId('clock-time');
  return Number(await loc.getAttribute('data-story-ms'));
};

test('RF4: at 360px the iframe has no horizontal overflow and shows the tabs', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await openHost(page);
  const frame = await embedFrame(page);
  await expect(frame.getByRole('tablist')).toBeVisible();
  const { scrollWidth, clientWidth } = await frame.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test('RF4: autoplay waits until the iframe is scrolled into view', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openHost(page, { embed: 'autoplay=1&lang=en', gap: '3000' });
  const frame = await embedFrame(page);
  await page.waitForTimeout(1000);
  expect(await storyMs(frame)).toBe(0);
  // Not merely throttled by the browser: the clock itself is not playing yet.
  await expect(frame.getByRole('button', { name: 'Run', exact: true })).toBeVisible();
  await page.locator('#embed').scrollIntoViewIfNeeded();
  await expect.poll(() => storyMs(frame)).toBeGreaterThan(0);
});

test('RF4: with reduced motion autoplay stays paused', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openHost(page, { embed: 'autoplay=1&lang=en' });
  const frame = await embedFrame(page);
  await page.waitForTimeout(1000);
  expect(await storyMs(frame)).toBe(0);
  await expect(frame.getByRole('button', { name: 'Run', exact: true })).toBeVisible();
});

test('RF5: two web components on one page keep independent clocks', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openHost(page);
  const first = page.locator('#wc1');
  const second = page.locator('#wc2');
  await expect(first.getByTestId('app-root')).toBeVisible();
  await expect(second.getByTestId('app-root')).toBeAttached();
  await first.getByRole('button', { name: 'Run', exact: true }).click();
  await expect.poll(() => storyMs(page, '#wc1')).toBeGreaterThan(0);
  await page.waitForTimeout(300);
  expect(await storyMs(page, '#wc2')).toBe(0);
});

test('the host receives jvm-visualizer:height and resizes the iframe', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openHost(page);
  await embedFrame(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as { heightMessages: number }).heightMessages)).toBeGreaterThan(0);
  await expect.poll(async () => (await page.locator('#embed').boundingBox())!.height).toBeGreaterThan(400);
});

test('a narrow iframe never reports the height of the wide layout', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return;
    const heights: number[] = [];
    (window as unknown as { heights: number[] }).heights = heights;
    addEventListener('message', (e) => { if (e.data?.type === 'jvm-visualizer:height') heights.push(e.data.height); });
  });
  await page.setViewportSize({ width: 1000, height: 800 });
  await openHost(page);
  const frame = await embedFrame(page);
  await expect(frame.getByRole('tab').first()).toBeVisible();
  await page.waitForTimeout(500);
  const heights = await page.evaluate(() => (window as unknown as { heights: number[] }).heights);
  expect(heights.length).toBeGreaterThan(0);
  // A browser that slows down offscreen iframes may never deliver the correction.
  expect(Math.max(...heights)).toBeLessThan(heights[heights.length - 1] + 100);
});

test('RF1: invalid parameters still render without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/embed.html?zoom=foo&t=-5&lang=fr');
  await expect(page.getByTestId('app-root')).toBeVisible();
  expect(await storyMs(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('web component attributes (any case) configure it and changes re-render it', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openHost(page);
  const wc = page.locator('#wc1');
  await expect(wc.getByTestId('main-view')).toHaveAttribute('data-mode', 'compare');
  await page.evaluate(() => {
    const el = document.getElementById('wc1')!;
    el.setAttribute('mode', 'map');
    el.setAttribute('cpuLimit', '2');
  });
  await expect(wc.getByTestId('main-view')).toHaveAttribute('data-mode', 'map');
  // HTML stored `cpulimit`; the element still read it as cpuLimit. Share links point at the
  // script's own site (here the preview root), not at the host page.
  await wc.getByTestId('share-button').click();
  const link = await wc.getByLabel('Link to this view').inputValue();
  expect(link).toMatch(/^http:\/\/localhost:\d+\/embed\.html\?/);
  expect(link).toContain('mode=map');
  expect(link).toContain('cpuLimit=2');
  expect(await wc.getByLabel('Embed as a web component').inputValue()).toMatch(/src="http:\/\/localhost:\d+\/wc\/jvm-visualizer\.js"/);
});

test('the AOT lane appears only when requested', async ({ page }) => {
  await page.goto('/embed.html');
  await expect(page.getByTestId('lane-row')).toHaveCount(3);
  await page.goto('/embed.html?lanes=traditional,traditional-aot,quarkus-jvm,native');
  await expect(page.getByTestId('lane-row')).toHaveCount(4);
  await expect(page.locator('[data-testid="lane-row"][data-lane="traditional-aot"]')).toBeVisible();
});

test('zoom=memory shows the four memory bands without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/embed.html?mode=map&zoom=memory&lane=traditional&t=20');
  for (const id of ['mem-metaspace', 'mem-codecache', 'mem-stacks', 'mem-heap']) await expect(page.getByTestId(id)).toBeVisible();
  expect(errors).toEqual([]);
});

test('G1 region grid shows with gc=g1&ram=1 without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/embed.html?mode=map&zoom=memory&lane=traditional&gc=g1&ram=1&t=30');
  await expect(page.getByTestId('g1-grid')).toBeVisible();
  expect(errors).toEqual([]);
});

test('compare with gc=zgc under load shows pause marks and the GC summary', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/embed.html?lanes=traditional,quarkus-jvm&gc=zgc&load=100000&t=60');
  await expect(page.getByTestId('gc-mark').first()).toBeAttached();
  await expect(page.getByTestId('gc-summary').first()).toBeVisible();
  expect(errors).toEqual([]);
});

const CPU_ZOOM = '/embed.html?mode=map&zoom=cpu&lane=traditional&t=30&lang=en';
const CPU_ZOOM_VIRTUAL = `${CPU_ZOOM}&threads=virtual&io=50&load=10000`;

function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** `scrollWidth` once it has held for half a second: it is briefly larger just after load. */
async function settledScrollWidth(page: Page, block = 'block-cpu'): Promise<number> {
  await page.getByTestId(block).waitFor();
  const handle = await page.waitForFunction(() => {
    const w = window as unknown as { settle?: { width: number; since: number } };
    const width = document.documentElement.scrollWidth;
    if (w.settle?.width !== width) w.settle = { width, since: performance.now() };
    return performance.now() - w.settle.since >= 500 ? width : null;
  });
  return (await handle.jsonValue())!;
}

test('threads=virtual shows mounted virtual threads in the CPU zoom without console errors', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.goto(CPU_ZOOM_VIRTUAL);
  await expect(page.getByTestId('thread-flow')).toBeVisible();
  await expect(page.getByTestId('thread-flow')).toContainText('Mounted, running on a carrier');
  expect(errors).toEqual([]);
});

test('io=50 shows the platform pool ceiling on the chart without console errors', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.goto('/embed.html?io=50&lang=en');
  await expect(page.getByTestId('pool-ceiling')).toBeAttached();
  await expect(page.getByTestId('pool-ceiling-text')).toContainText('4,000 req/s');
  expect(errors).toEqual([]);
});

test('at 360px the virtual-thread CPU zoom adds no horizontal overflow', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(CPU_ZOOM);
  const baseline = await settledScrollWidth(page);
  await page.goto(CPU_ZOOM_VIRTUAL);
  await expect(page.getByTestId('thread-flow')).toBeVisible();
  expect(await settledScrollWidth(page)).toBeLessThanOrEqual(baseline);
  expect(errors).toEqual([]);
});

const JIT_ZOOM = '/embed.html?mode=map&zoom=jit&lane=traditional&types=3&t=36&lang=en';

test('zoom=jit with types=3 shows the inlining tree and the deopt reason without console errors', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.goto(JIT_ZOOM);
  await expect(page.getByTestId('c2-tree')).toBeVisible();
  await expect(page.getByTestId('c2-tree')).toContainText('virtual call');
  await expect(page.getByTestId('c2-panel')).toContainText('bimorphic_or_optimized_type_check');
  expect(errors).toEqual([]);
});

test('types=3 and inline=0 explain the throughput chart without console errors', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.goto('/embed.html?types=3&lang=en');
  await expect(page.getByTestId('jit-text')).toContainText('about 2.7×');
  await page.goto('/embed.html?inline=0&lang=en');
  await expect(page.getByTestId('jit-text')).toContainText('loses most of its gain');
  expect(errors).toEqual([]);
});

test('at 360px the C2 panel adds no horizontal overflow', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(JIT_ZOOM.replace('zoom=jit', 'zoom=cpu'));
  const baseline = await settledScrollWidth(page);
  await page.goto(JIT_ZOOM);
  await expect(page.getByTestId('c2-tree')).toBeVisible();
  expect(await settledScrollWidth(page, 'block-engine')).toBeLessThanOrEqual(baseline);
  expect(errors).toEqual([]);
});

const TIMELINE = '/embed.html?mode=timeline&lane=traditional&t=21.6&lang=pt';

test('at 360px the timeline adds no horizontal overflow and puts each row label above its row', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(TIMELINE);
  await expect(page.getByTestId('timeline-detail')).toContainText('jdk.Deoptimization');
  expect(await settledScrollWidth(page, 'timeline-view')).toBeLessThanOrEqual(360);
  const rows = page.getByTestId('timeline-row');
  await expect(rows).toHaveCount(7);
  for (const row of await rows.all()) {
    const label = (await row.locator('.label').boundingBox())!;
    const plot = (await row.getByRole('img').boundingBox())!;
    expect(label.y + label.height).toBeLessThanOrEqual(plot.y);
  }
  expect(errors).toEqual([]);
});

test('timeline with rec=default counts what it leaves out, and the map button opens the engine', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.goto(`${TIMELINE}&rec=default`);
  await expect(page.getByTestId('timeline-count')).toHaveText('Com default: 18 eventos gravados, 156 de fora');
  await page.getByRole('button', { name: 'Ver no mapa' }).click();
  await expect(page.getByTestId('main-view')).toHaveAttribute('data-mode', 'map');
  await expect(page.locator('[data-testid="block-engine"][data-zoomed="true"]')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const query of ['lane=native&t=30', 'cores=32&load=100000&win=30&t=36', 'gc=zgc&load=100000&ram=1&t=36']) {
  test(`timeline with ${query} has no console errors`, async ({ page }) => {
    const errors = consoleErrors(page);
    await page.goto(`/embed.html?mode=timeline&${query}`);
    await expect(page.getByTestId('timeline-mark').first()).toBeAttached();
    expect(errors).toEqual([]);
  });
}

for (const beans of [2000, 1950]) {
  test(`at 360px a lane that is ready late (beans=${beans}) does not widen the timeline`, async ({ page }) => {
    const errors = consoleErrors(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(`${TIMELINE}&beans=${beans}&cores=1`);
    expect(await settledScrollWidth(page, 'timeline-view')).toBeLessThanOrEqual(360);
    // ready at 117.6 s with 1950 beans, and after the end of the run with 2000
    await expect(page.getByTestId('overview-ready')).toHaveCount(beans === 2000 ? 0 : 1);
    expect(errors).toEqual([]);
  });
}

test('at 360px the recording command keeps java and its option on one line, and is copied as it is', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  for (const url of [TIMELINE, '/embed.html?mode=timeline&lane=native&rec=profile&lang=pt']) {
    await page.goto(url);
    const command = page.getByTestId('timeline-command');
    const seen = await command.evaluate((el) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const lines: string[] = [];
      let top = -Infinity;
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        for (let i = 0; i < n.textContent!.length; i++) {
          const range = document.createRange();
          range.setStart(n, i);
          range.setEnd(n, i + 1);
          const box = range.getClientRects()[0];
          if (!box || n.textContent![i] === '\n') continue;
          if (box.top > top + 4) lines.push('');
          top = Math.max(top, box.top);
          lines[lines.length - 1] += n.textContent![i];
        }
      }
      getSelection()!.selectAllChildren(el);
      return { lines, copied: getSelection()!.toString().trim(), text: el.textContent };
    });
    expect(seen.lines.some((l) => /^(java "|\.\/app )-XX:StartFlightRecording[:=]/.test(l)), seen.lines.join('\n')).toBe(true);
    expect(seen.copied).toBe(seen.text);
    expect(await settledScrollWidth(page, 'timeline-view')).toBeLessThanOrEqual(360);
  }
});
