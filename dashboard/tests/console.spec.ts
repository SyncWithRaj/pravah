import { test, expect, type Page } from '@playwright/test';
const account = {
  id: 'test-1',
  username: 'operator',
  role: 'ADMIN',
  email: 'test@example.test',
};
async function login(
  page: Page,
  user = 'operator',
  password = 'example-password',
) {
  await page.goto('/');
  await page.getByLabel('Username or email').fill(user);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    page.getByRole('heading', { name: 'Overview', exact: true, level: 1 }),
  ).toBeVisible();
}
async function fixture(page: Page, role = 'ADMIN') {
  const user = { ...account, role };
  const file = {
    name: 'sample.mp4',
    id: 'file-1',
    mimeType: 'video/mp4',
    status: 'COMPLETED',
    currentVersion: { versionNumber: 2, size: '1024' },
    currentVersionId: 'v2',
    createdAt: '2026-01-01T11:00:00Z',
    totalSize: '1024',
  };
  const nodes = [
    {
      id: 'a',
      name: 'Mumbai Edge',
      region: 'ap-south-1',
      latitude: 19.076,
      longitude: 72.8777,
    },
    {
      id: 'b',
      name: 'Virginia Edge',
      region: 'us-east-1',
      latitude: 37.43,
      longitude: -78.65,
    },
    {
      id: 'c',
      name: 'Frankfurt Edge',
      region: 'eu-central-1',
      latitude: 50.11,
      longitude: 8.68,
    },
  ].map((n) => ({
    ...n,
    missedCycles: 0,
    status: 'HEALTHY',
    endpointUrl: 'http://localhost:3001',
  }));
  await page.routeWebSocket(/socket\.io/, (socket) => {
    socket.send(
      '0' +
        JSON.stringify({
          sid: 'test',
          upgrades: [],
          pingInterval: 25000,
          pingTimeout: 20000,
          maxPayload: 1000000,
        }),
    );
    socket.onMessage((m) => {
      if (String(m).startsWith('40')) {
        socket.send('40{"sid":"test"}');
        socket.send('42["connection_ack",{"status":"connected"}]');
        socket.send(
          '42["telemetry.throughput",{"requestsPerSecond":1,"bandwidthBps":512,"totalHits":1,"totalMisses":1,"totalBytesDelivered":1024}]',
        );
      }
    });
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.slice(7);
    const body: Record<string, unknown> = {
      '/auth/login': {
        user,
        access_token: 'private-test',
        refresh_token: 'private-refresh',
      },
      '/auth/me': { user },
      '/metadata/files': {
        data: [file],
        meta: { total: 1, page: 1, totalPages: 1 },
      },
      '/admin/health/nodes': {
        nodes,
        total: 3,
        healthy: 3,
        down: 0,
        degraded: 0,
      },
      '/admin/replication/failed': { jobs: [] },
      '/admin/replication/status/file-1': {
        jobs: [],
        completed: 0,
        totalJobs: 0,
        inProgress: 0,
        pending: 0,
        failed: 0,
      },
    };
    const headers = {
      'access-control-allow-origin': 'http://localhost:8080',
      'access-control-expose-headers': 'Content-Range, X-Cache',
    };
    if (path === '/download/file-1')
      return route.fulfill({
        status: 206,
        headers: { ...headers, 'content-range': 'bytes 0-3/1024' },
        body: 'data',
      });
    return route.fulfill({ headers, json: body[path] ?? {} });
  });
}
test('session, role filtering and sign-out', async ({ page }) => {
  await fixture(page, 'VIEWER');
  await login(page);
  await page.reload();
  await expect(
    page.getByRole('link', { name: 'Files', exact: true }),
  ).toBeVisible();
  for (const name of ['Replication', 'Dead letter queue', 'Uploads'])
    await expect(page.getByRole('link', { name })).toHaveCount(0);
  await page.getByRole('link', { name: 'API keys' }).click();
  await expect(page.getByRole('heading', { name: 'Your keys' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create key' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Files', exact: true }).click();
  await page.getByRole('button', { name: 'sample.mp4' }).click();
  await expect(page.getByRole('button', { name: 'Delete file' })).toHaveCount(
    0,
  );
  await page.goto('/replication');
  await expect(
    page.getByRole('heading', { name: 'Overview', level: 1 }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(page.getByLabel('Password')).toBeVisible();
});
test('request, presentation and sanitized history', async ({ page }) => {
  await fixture(page);
  await login(page);
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await page.getByLabel('Toggle theme').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('link', { name: 'Request explorer' }).click();
  await page.getByPlaceholder('Full file').fill('0-3');
  await page.getByText('Test range').click();
  await expect(page.locator('dd .badge')).toHaveText('Unknown');
  await page.getByText('Repeat', { exact: true }).click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByLabel('Presentation mode').click();
  await expect(page.getByLabel('API inspector')).toHaveCount(0);
  await expect(page.locator('body')).not.toContainText(account.email);
  await page.getByLabel('Presentation mode').click();
  await page.getByRole('link', { name: 'API inspector' }).click();
  await expect(page.locator('body')).not.toContainText('private-test');
});
test('overview fits all requested viewport widths', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await fixture(page);
  await login(page);
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [1366, 768],
    [1024, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(
      page.getByRole('button', { name: 'Mumbai Edge HEALTHY' }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: 'test-results/fixture-overview-' + width + '.png',
      fullPage: true,
    });
  }
  expect(errors).toEqual([]);
});
test('live account · read-only smoke test and captures', async ({ page }) => {
  test.skip(
    !process.env.PRAVAH_TEST_USER || !process.env.PRAVAH_TEST_PASSWORD,
    'Requires a local test account',
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await login(
    page,
    process.env.PRAVAH_TEST_USER!,
    process.env.PRAVAH_TEST_PASSWORD!,
  );
  await page.reload();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Mumbai Edge', { exact: true }).first(),
  ).toBeVisible();
  await page.getByLabel('Presentation mode').click();
  for (const route of [
    '',
    'demo',
    'files',
    'explorer',
    'replication',
    'streaming',
    'network',
  ]) {
    const link = page.locator('nav a[href="/' + route + '"]');
    if (!(await link.count())) continue;
    await link.click();
    await expect(page.locator('.skeleton')).toHaveCount(0);
    await page.screenshot({
      path: 'test-results/live-' + (route || 'overview') + '.png',
      fullPage: true,
    });
  }
});
test('pause between chunks, reload, reconcile and assemble', async ({
  page,
}) => {
  await fixture(page);
  const sample = {
    name: 'transfer.bin',
    mimeType: 'application/octet-stream',
    buffer: Buffer.alloc(5 * 1024 * 1024 + 100, 42),
  };
  const seen: number[] = [];
  let release!: () => void;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/upload/**', async (route) => {
    const req = route.request(),
      url = req.url();
    const headers = { 'access-control-allow-origin': 'http://localhost:8080' };
    if (url.endsWith('/init')) {
      expect(req.postDataJSON().totalChunks).toBe(2);
      return route.fulfill({ headers, json: { fileId: 'session' } });
    }
    if (url.includes('/chunk/')) {
      const index = Number(url.split('/').pop());
      seen.push(index);
      expect(req.headers()['content-type']).toContain('multipart/form-data');
      if (!index) await first;
      return route.fulfill({ headers, json: { success: true } });
    }
    if (url.includes('/status/'))
      return route.fulfill({
        headers,
        json: {
          status: 'UPLOADING',
          name: sample.name,
          totalChunks: 2,
          verifiedChunks: [0],
        },
      });
    return route.fulfill({ headers, json: { status: 'COMPLETED' } });
  });
  await login(page);
  await page.getByRole('link', { name: 'Uploads', exact: true }).click();
  const original = Date.now();
  await page.clock.setFixedTime(new Date(original));
  await page.locator('input[type=file]').setInputFiles(sample);
  await page.getByText('Start upload').click();
  await expect.poll(() => seen.length).toBe(1);
  await page.getByText('Pause', { exact: true }).click();
  release();
  await expect(page.getByText('Paused', { exact: true })).toBeVisible();
  // A synthetic file created on reload needs the same lastModified field.
  const modified = await page.evaluate(
    () => JSON.parse(localStorage.getItem('pravah.upload.test-1')!).modified,
  );
  await page.reload();
  await page.locator('input[type=file]').evaluate((input, lastModified) => {
    const data = new DataTransfer();
    data.items.add(
      new File(
        [new Uint8Array(5 * 1024 * 1024 + 100).fill(42)],
        'transfer.bin',
        { lastModified },
      ),
    );
    (input as HTMLInputElement).files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, modified);
  await expect(page.getByText('Available', { exact: true })).toBeVisible();
  expect(seen).toEqual([0, 1]);
});
