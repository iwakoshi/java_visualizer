import { expect, test, type FrameLocator, type Page } from '@playwright/test';

const PAGE = '/config.html?lang=pt';
const LIVE = 'Heap vivo depois de um GC completo (MiB)';
const OFF_HEAP = 'Pico de memória fora do heap (MiB)';

function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

const widths = (page: Page) => page.evaluate(() => ({
  scroll: document.documentElement.scrollWidth,
  client: document.documentElement.clientWidth,
}));
async function expectNoOverflow(page: Page, where: string): Promise<void> {
  const { scroll, client } = await widths(page);
  expect(scroll, where).toBeLessThanOrEqual(client);
}

const copied = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

async function measure(scope: Page | FrameLocator, live: string, offHeap: string): Promise<void> {
  await scope.getByText('Medi minha app (opcional)').click();
  await scope.getByLabel(LIVE).fill(live);
  await scope.getByLabel(OFF_HEAP).fill(offHeap);
}

test('at 360px no tab, measurement, error or shown link widens the page', async ({ page }) => {
  const errors = consoleErrors(page);
  // A clipboard that refuses, so that the link shows up in its field.
  await page.addInitScript(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')); });
  await page.setViewportSize({ width: 360, height: 800 });
  for (const app of ['JVM (JDK 25)', 'Executável native']) {
    await page.goto(PAGE);
    await page.getByLabel(app).check();
    await measure(page, '200', '220');
    for (const tab of ['Kubernetes', 'Helm', 'Servidor (systemd)']) {
      await page.getByRole('tab', { name: tab }).click();
      await expect(page.getByTestId('config-file').first()).toBeVisible();
      await expectNoOverflow(page, `${app}, ${tab}`);
    }
    await page.getByRole('button', { name: 'Copiar link' }).click();
    await expect(page.getByLabel('Link desta configuração')).toBeVisible();
    await expectNoOverflow(page, `${app}, link field`);
    for (const label of ['CPU', 'Memória disponível (MiB)', LIVE, OFF_HEAP]) await page.getByLabel(label, { exact: true }).fill('1e3');
    await expect(page.locator('[aria-invalid="true"]')).toHaveCount(4);
    await expectNoOverflow(page, `${app}, errors`);
  }
  expect(errors).toEqual([]);
});

test('the default Kubernetes file is shown and copied', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errors = consoleErrors(page);
  await page.goto(PAGE);
  const file = page.getByTestId('config-file').locator('pre');
  await expect(file).toContainText('-Xmx1536m');
  await page.getByRole('button', { name: 'Copiar deployment.yaml' }).click();
  await expect(page.getByText('Copiado!')).toBeVisible();
  expect(await copied(page)).toBe(await file.textContent());
  expect(errors).toEqual([]);
});

test('the copied link carries no measurement', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(PAGE);
  await measure(page, '200', '220');
  await expect(page.getByTestId('config-summary')).toContainText(/608.*896/s);
  await page.getByRole('button', { name: 'Copiar link' }).click();
  await expect(page.getByText('Copiado!')).toBeVisible();
  expect(await copied(page)).toBe(`${baseURL}config.html?lang=pt`);
});

test('"see in the simulation" opens the visualizer in a new tab with G1 selected', async ({ page, context }) => {
  const errors: string[] = [];
  context.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  context.on('weberror', (e) => errors.push(e.error().message));
  await page.goto(PAGE);
  const [visualizer] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('link', { name: 'Ver na simulação' }).click(),
  ]);
  await expect(visualizer.getByTestId('lane-row')).toHaveCount(1);
  await expect(visualizer.getByTestId('settings-panel').getByLabel('Coletor de lixo (GC)')).toHaveValue('g1');
  expect(errors).toEqual([]);
  expect(page.url()).toContain('config.html');
});

test('typing, measurements included, makes no request and changes no address or storage', async ({ page }) => {
  await page.goto(PAGE);
  await page.waitForLoadState('networkidle');
  const requests: string[] = [];
  page.context().on('request', (r) => requests.push(r.url()));
  const address = page.url();
  await measure(page, '200', '220');
  await page.getByLabel('CPU', { exact: true }).fill('4');
  await page.getByLabel('Memória disponível (MiB)').fill('4096');
  await page.getByRole('tab', { name: 'Helm' }).click();
  await expect(page.getByTestId('config-summary')).toContainText('608');
  await page.waitForTimeout(1000);
  expect(requests).toEqual([]);
  expect(page.url()).toBe(address);
  expect(await page.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length)).toBe(0);
});

test('in an iframe the host receives the height and the links leave the frame alone', async ({ page, context, baseURL }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.route('**/__config-host.html', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><title>Host</title>
<iframe title="config" allow="clipboard-write" style="width:100%;height:200px;border:0"></iframe>
<script>
  window.heights = [];
  addEventListener('message', function (e) {
    if (e.data && e.data.type === 'jvm-visualizer:height') window.heights.push(e.data.height);
  });
  document.querySelector('iframe').src = '/config.html?lang=pt';
</script>`,
  }));
  await page.goto('/__config-host.html');
  const frame = page.frameLocator('iframe');
  await expect(frame.getByTestId('config-summary')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Math.max(0, ...(window as unknown as { heights: number[] }).heights))).toBeGreaterThan(400);
  await frame.getByRole('button', { name: 'Copiar link' }).click();
  await expect(frame.getByText('Copiado!')).toBeVisible();
  expect(await copied(page)).toBe(`${baseURL}config.html?lang=pt`);
  const [visualizer] = await Promise.all([
    context.waitForEvent('page'),
    frame.getByRole('link', { name: 'Abrir o visualizador' }).click(),
  ]);
  await expect(visualizer.getByTestId('app-root')).toBeVisible();
  await expect(frame.getByTestId('config-summary')).toBeVisible();
});
