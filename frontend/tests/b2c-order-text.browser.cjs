const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const base = process.env.HD_PREVIEW_URL || 'http://127.0.0.1:5192';
const captureDir = process.env.HD_B2C_UX_CAPTURE_DIR;
const longIdentifier = 'SC-FIXTURE-20261203-IDENTIFIER-B2C-YANG-PANJANG-UNTUK-MENGUJI-SATU-BARIS-DAN-SALIN-TEKS-LENGKAP';
const activeOrder = (id, scIn, fields = {}) => ({
  id: `3200000${id}-1000-4000-8000-000000000001`, command: 'config_psb', module: 'LOGIC_PSB',
  status: 'IN_PROGRESS', ownerId: 2, ownerName: 'HD Fixture', version: 1, scIn,
  inet: '015224891010', inetMasked: '••••1010', snOnt: 'SYNTHETIC-SN-9281', startedAt: '2026-12-02T15:55:00Z',
  receivedAt: '2026-12-02T15:50:00Z', purpose: 'MOBAN INET NOK', ...fields
});
const first = activeOrder(1, 'SC-32000001', { inet: '015224891011', snOnt: 'SYNTHETIC-SN-9282' });
const long = activeOrder(2, longIdentifier, { escalated: true });
const incoming = [
  activeOrder(3, 'SC-32000003', { status: 'WAITING', ownerId: null, ownerName: null, startedAt: null }),
  activeOrder(4, 'SC-32000004', { status: 'WAITING', ownerId: null, ownerName: null, startedAt: null })
];
const now = '2026-12-02T16:35:00Z';
const delayForCard = 600;

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.HD_CHROMIUM_PATH || undefined });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, permissions: ['clipboard-read', 'clipboard-write'] });
    await context.addInitScript(() => {
      sessionStorage.setItem('hdwork:operational:checkin:2', 'ONLINE');
      window.EventSource = class extends EventTarget { close() {} };
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      assert.equal(route.request().method(), 'GET');
      const json = data => route.fulfill({ json: data });
      if (url.pathname === '/api/auth/me') return json({ success: true, csrf: 'a'.repeat(64),
        data: { id: 2, role: 'HD', username: 'fixture', name: 'HD Fixture', modules: ['LOGIC_PSB'] } });
      const path = url.pathname.replace('/api/operations', '');
      if (path === '/recap') return json({ data: { waiting: incoming.length } });
      if (path === '/orders') return json({
        data: url.searchParams.get('tab') === 'process' ? [first, long] : incoming, serverNow: now, hasMore: false,
        capabilities: { escalate: true }
      });
      if (path === '/order-notes') return json({ data: [first, long].map(({ id }) => ({ id, text: '', updatedAt: null, updatedBy: null })) });
      if (path === '/chat/incoming-summary') return json({ data: [] });
      if (/^\/chat\/.+\/messages$/.test(path)) return json({ routeActive: true, data: [], hasMore: false });
      const order = [first, long].find(order => path === '/orders/' + order.id);
      if (order) return json({ data: order, serverNow: now, history: [], originalMessage: 'Pesan asli untuk ' + order.scIn,
        capabilities: { escalate: true, completionConfirmation: true } });
      throw new Error('Unexpected fixture request ' + path);
    });

    const capture = name => captureDir && page.screenshot({ path: captureDir + '/' + name + '.png', animations: 'disabled' });
    const firstSelected = () => page.getByRole('button', { name: new RegExp(first.scIn) }).getAttribute('aria-current');
    const selection = () => page.evaluate(() => window.getSelection().toString());
    async function copySelection(expected) {
      await page.keyboard.press('Control+c');
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), expected);
    }
    async function checkPickAlignment(min, max) {
      await page.getByRole('button', { name: 'PICK', exact: true }).first().waitFor();
      const layout = await page.getByRole('button', { name: 'PICK', exact: true }).first().evaluate(button => {
        const table = button.closest('table');
        const header = table.tHead.rows[0].cells[5];
        const shifted = button.getBoundingClientRect();
        const heading = header.getBoundingClientRect().left + parseFloat(getComputedStyle(header).paddingLeft);
        table.style.setProperty('--op-incoming-action-space', '0px');
        const original = button.getBoundingClientRect();
        table.style.removeProperty('--op-incoming-action-space');
        return { distance: original.x - shifted.x, aligned: Math.abs(heading - shifted.x) < 1, width: shifted.width, height: shifted.height };
      });
      assert.ok(layout.distance >= min && layout.distance <= max, JSON.stringify(layout));
      assert.ok(layout.aligned);
      assert.equal(layout.width, 58);
      assert.equal(layout.height, 28);
    }

    await page.goto(base + '/work/B2C/LOGIC');
    await checkPickAlignment(50, 80);
    await capture('01-order-masuk-aksi');
    await page.setViewportSize({ width: 1024, height: 850 });
    await checkPickAlignment(49, 51);
    await page.setViewportSize({ width: 1790, height: 950 });
    await checkPickAlignment(79, 80.5);
    await page.setViewportSize({ width: 1440, height: 950 });
    const tab = page.getByRole('button', { name: 'PROSES CEK', exact: true });
    await tab.click();
    const link = page.getByRole('link', { name: longIdentifier, exact: true });
    const row = link.locator('xpath=ancestor::tr');
    await link.waitFor();
    assert.equal(await link.getAttribute('title'), longIdentifier);
    assert.ok(await link.evaluate(node => {
      const style = getComputedStyle(node);
      return node.scrollWidth > node.clientWidth && style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap';
    }));
    for (const value of [long.inet, long.snOnt, 'ESKALASI']) await row.getByText(value, { exact: true }).waitFor();
    await row.getByRole('button', { name: 'Salin identifier order' }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), longIdentifier);
    await capture('02-proses-cek-identifier');

    await page.getByRole('link', { name: first.scIn, exact: true }).click();
    await page.getByText('Pesan asli untuk ' + first.scIn, { exact: true }).waitFor();
    const card = page.getByRole('button', { name: new RegExp(longIdentifier) });
    const field = value => card.locator('[data-selectable-work-text]').filter({ hasText: value });
    const identifier = field(longIdentifier);
    await identifier.dblclick({ position: { x: 45, y: 8 } });
    await page.waitForTimeout(delayForCard);
    assert.equal(await selection(), longIdentifier);
    assert.equal(await firstSelected(), 'true');
    await copySelection(longIdentifier);
    await page.getByRole('button', { name: 'Gunakan mode malam' }).click();
    await identifier.dblclick({ position: { x: 45, y: 8 } });
    await capture('03-pekerjaan-saya-seleksi-gelap');

    const inet = field(long.inet);
    const inetBox = await inet.boundingBox();
    await page.mouse.move(inetBox.x + 3, inetBox.y + inetBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(inetBox.x + inetBox.width * .65, inetBox.y + inetBox.height / 2, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(delayForCard);
    const partialInet = await selection();
    assert.ok(partialInet.length > 1 && partialInet.length < long.inet.length && long.inet.includes(partialInet), partialInet);
    assert.equal(await firstSelected(), 'true');
    await copySelection(partialInet);
    await field(long.snOnt).dblclick({ position: { x: 30, y: 8 } });
    await page.waitForTimeout(delayForCard);
    await copySelection(long.snOnt);
    assert.equal(await firstSelected(), 'true');
    await identifier.click({ position: { x: 45, y: 8 } });
    await page.getByText('Pesan asli untuk ' + longIdentifier, { exact: true }).waitFor();
    assert.equal(await card.getAttribute('aria-current'), 'true');
    const firstCard = page.getByRole('button', { name: new RegExp(first.scIn) });
    await firstCard.click({ position: { x: 2, y: 2 } });
    await page.getByText('Pesan asli untuk ' + first.scIn, { exact: true }).waitFor();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Kembali ke daftar pekerjaan', exact: true }).click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture('04-pekerjaan-saya-mobile');
    const touch = await context.newCDPSession(page);
    await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    const mobileIdentifier = await identifier.boundingBox();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: mobileIdentifier.x + 30, y: mobileIdentifier.y + 8 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.getByText('Pesan asli untuk ' + longIdentifier, { exact: true }).waitFor();
    await touch.detach();
    await page.goto(base + '/work/B2C/LOGIC');
    const pick = page.getByRole('button', { name: 'PICK', exact: true }).first();
    await pick.waitFor();
    assert.equal((await pick.boundingBox()).width, 58);
    assert.equal((await pick.boundingBox()).height, 28);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture('05-order-masuk-mobile');
    assert.deepEqual(errors, []);
    console.log('PASS: B2C single-line identifier and full clipboard, text selection versus card navigation, responsive PICK alignment, dark and mobile.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
