const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { performance } = require('../../src/operations/hd-performance');

async function run() {
  const base = process.env.HD_PREVIEW_URL || 'http://127.0.0.1:5199';
  const browser = await chromium.launch({ executablePath: process.env.HD_CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(7000);
    const requests = [], changes = [], errors = [];
    const syncPosts = [];
    const user = {
      id: 2, name: 'Penguji', username: 'synthetic', role: 'SUPER_ADMIN',
      city_id: null, modules: ['TIAL', 'REQ', 'LOGIC_MO', 'LOGIC_PSB']
    };
    const commands = ['order', 'config_psb', 'mo', 'req'];
    const names = ['Andi','Arif','Bagus','Budi','Dika','Fajar','Ilham','Rian','Rizky','Wahyu'];
    let version = 0, weights = Object.fromEntries(commands.map(command => [command, { done: 1, failed: 1 }]));
    let failLoad = false, failSave = false, sync = false, legacyEnabled = false, mapped = false;
    const legacyPosts = [];
    const legacyKeys = ['order', 'mo', 'config_psb'];
    const legacyCounts = { valid:6, skipped:3, ignoredStatus:1, invalidDate:1, invalidName:1 };
    const legacySources = legacyKeys.map(command => ({ command, spreadsheet:command === 'order' ? null : 'fixtureLegacyId', tab:command,
      result:null, lastAttempt:null, lastSuccess:null }));
    const pending = { id: 'fixture', state: 'PENDING', old_count: 8, new_count: 4, created_at: '2026-11-30T03:00:00Z', counts: { read:4,modify:3,disconnect:1,ignored:0,invalidDate:0,processed:4 } };
    await page.addInitScript(() => {
      sessionStorage.setItem('hdwork:operational:checkin:2', 'ONLINE');
      window.EventSource = class extends EventTarget { close() {} };
    });
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const json = (data, status = 200) => route.fulfill({ json: data, status });
      if (url.pathname === '/api/auth/me') return json({ success: true, data: user, csrf: 'a'.repeat(64) });
      if (url.pathname === '/api/operations/people') return json({ data: [], hasMore: false });
      if (url.pathname === '/api/operations/recap') return json({ data: { total: 4, durationCount: 1, waiting: 1, process: 1, done: 1, failed: 1, averageDurationSeconds: 60 } });
      if (url.pathname === '/api/operations/recap/performance/weights') {
        assert.equal(route.request().headers()['x-csrf-token'], 'a'.repeat(64));
        const body = route.request().postDataJSON();
        if (failSave) return json({ message: 'Penyimpanan fixture gagal.' }, 409);
        assert.equal(body.version, Array(4).fill(version).join(':'));
        changes.push(body);
        weights = body.weights;
        version++;
        return json({ success: true });
      }
      if (url.pathname === '/api/operations/recap/performance-sync') return json({
        pending, history: [pending], people: [{ id: 10, name: 'Andi' }], pics: [{ id: 'a', pic: 'Andi Sheets', user_id: null }],
        auto: true, configured: true, firstHour: 9, next: '2026-11-30T08:00:00Z'
      });
      const legacyBase = '/api/operations/recap/performance-sync/legacy';
      if (url.pathname === legacyBase) return json({
        sources:legacySources, aliases:[{ name:'ANDI BOT', userId:mapped ? 10 : null }, { name:'SARI BOT', userId:null }],
        people:[{ id:10, name:'Andi' }]
      });
      if (url.pathname.startsWith(legacyBase + '/')) {
        assert.equal(user.role, 'SUPER_ADMIN');
        assert.equal(route.request().headers()['x-csrf-token'], 'a'.repeat(64));
        const action = url.pathname.split('/').at(-1);
        const body = route.request().postDataJSON();
        legacyPosts.push({ action, body });
        if (action === 'test') return json({ validation:legacyCounts });
        if (action === 'source') {
          Object.assign(legacySources.find(source => source.command === body.source), { spreadsheet:body.spreadsheet, tab:body.tab });
          return json({ success:true });
        }
        if (action === 'mapping') {
          assert.equal(body.name, 'ANDI BOT');
          mapped = body.userId != null;
          return json({ success:true });
        }
        assert.equal(action, 'sync');
        const sources = legacySources.filter(source => body.source === 'all' || source.command === body.source);
        const time = '2026-11-30T03:00:00Z';
        for (const source of sources) {
          source.lastAttempt = time;
          if (source.command === 'mo') {
            source.result = { status:'FAILED', error:'Google Sheets gagal dibaca.' };
          } else {
            source.lastSuccess = time;
            source.result = { status:'APPLIED', counts:legacyCounts };
          }
        }
        return json({ results:Object.fromEntries(sources.map(source => [source.command, source.result])) });
      }
      if (url.pathname.startsWith('/api/operations/recap/performance-sync/')) {
        const request = route.request();
        assert.equal(request.method(), 'POST');
        assert.equal(request.headers()['x-csrf-token'], 'a'.repeat(64));
        const action = url.pathname.split('/').at(-1);
        assert.ok(['test', 'source', 'weights'].includes(action));
        syncPosts.push({ action, body: request.postDataJSON() });
        return json(action === 'weights' ? { success: true } : { validation: pending.counts });
      }
      if (url.pathname === '/api/operations/recap/performance') {
        const query = Object.fromEntries(url.searchParams);
        requests.push(query);
        if (failLoad) return json({ message: 'Data fixture belum tersedia.' }, 503);
        const connection = {
          query: async sql => {
            if (sql.includes('hd2_ps_weight')) return [[{ order_type: 'MODIFY', completed: 2, cancelled: 1 }, { order_type: 'DISCONNECT', completed: 3, cancelled: 1 }]];
            if (sql.includes('hd2_ps_count')) return [[{ year:2026 }]];
          }, beginTransaction: async () => {}, commit: async () => {}, release() {},
          execute: async (sql, params) => {
            if (sql.includes('hd2_legacy_perf_count')) {
              if (sql.includes('DISTINCT YEAR')) return [mapped ? [{ year:2024 }] : []];
              return [mapped ? legacyKeys.filter(command => params.includes(command)).map(command => ({ id:10,command,count:6 })) : []];
            }
            if (sql.includes('hd2_ps_count')) return [[{ id:10,order_type:'MODIFY',order_status:'COMPWORK',count:2 }, { id:10,order_type:'DISCONNECT',order_status:'CANCLWORK',count:1 }]];
            if (sql.includes('hd2_performance_weights')) return [commands.map(command => ({
              command, done_weight: weights[command].done, failed_weight: weights[command].failed, version
            }))];
            if (sql.includes('FROM users')) return [names.map((name, index) => ({ id: index + 10, name }))];
            if (sql.includes('SELECT DISTINCT YEAR')) return [[{ year: 2026 }, { year: 2025 }]];
            const selected = commands.filter(command => params.includes(command));
            return [names.slice(0, -1).flatMap((_, index) => selected.flatMap((command, ci) => [
              { id: index + 10, command, status: 'DONE', count: 1 + ((index + ci * 3) % 10) },
              { id: index + 10, command, status: 'FAILED', count: (index + ci) % 4 },
            ]))];
          }
        };
        if (sync) process.env.HDWORK2_PERFORMANCE_SYNC_ENABLED = 'true';
        if (legacyEnabled) process.env.HDWORK2_LEGACY_PERFORMANCE_ENABLED = 'true';
        return json(await performance({ getConnection: async () => connection }, query, user));
      }
      return json({}, 404);
    });

    await page.goto(base + '/recap');
    await page.getByRole('heading', { name: 'Ringkasan order' }).waitFor();
    assert.equal(requests.length, 0);
    await page.getByRole('button', { name: 'Performansi HD' }).click();
    const tab = page.getByRole('region', { name: 'Performansi HD' });
    const summary = tab.locator('dl');
    const bars = tab.getByRole('region', { name:'Grafik poin per HD' });
    const dialog = page.getByRole('dialog', { name:'Detail Performansi HD' });
    const ready = () => tab.getByRole('heading', { name:'Total Poin per HD' }).waitFor();
    const capture = name => process.env.HD_PERFORMANCE_CAPTURE_DIR && page.screenshot({
      path: process.env.HD_PERFORMANCE_CAPTURE_DIR + '/' + name + '.png', animations:'disabled'
    });
    await ready();
    await bars.getByRole('button', { name: 'Wahyu, 0 poin' }).focus();
    await tab.getByRole('status').getByText('Wahyu · 0 poin', { exact: true }).waitFor();
    assert.equal(requests[0].area, 'ALL');
    assert.equal(requests[0].period, 'weekly');
    await bars.getByRole('button', { name:/^Andi,/ }).click();
    await dialog.getByRole('heading', { name:'Andi', exact:true }).waitFor();
    assert.deepEqual(await dialog.getByRole('columnheader').allTextContents(), ['Pekerjaan','Selesai','Gagal','Poin','Kontribusi']);
    assert.equal(await dialog.getByRole('row').count(), 5);
    await page.keyboard.press('Escape');
    await dialog.waitFor({state:'hidden'});
    await bars.getByRole('button', {name:/^Andi,/}).evaluate(node => { if (node !== document.activeElement) throw Error('Focus did not return to the selected HD'); });
    await tab.getByRole('button', { name:'Per Kategori', exact:true }).click();
    assert.ok(await tab.locator('.pa-stacked').count());
    await tab.getByRole('button', { name:'Breakdown Pekerjaan', exact:true }).click();
    await tab.getByLabel('Urutkan performansi').selectOption('name');
    const table = tab.getByRole('table').first();
    assert.equal(await table.getByRole('row').count(), 11);
    assert.match(await table.getByRole('row').nth(1).innerText(), /Andi/);
    await table.getByRole('button', { name:'Andi', exact:true }).click();
    await dialog.getByRole('button', { name:'Tutup detail' }).click();
    await tab.getByRole('button', { name:'Overview', exact:true }).click();
    await tab.getByLabel('Modul performansi').selectOption('LOGIC');
    await tab.getByLabel('Tahun').selectOption('2025');
    await tab.getByLabel('Bulan').selectOption('2');
    await tab.getByRole('button', { name: 'Harian' }).click();
    await tab.getByLabel('Tanggal WIB').fill('2025-02-17');
    await ready();
    assert.deepEqual(requests.at(-1), { area: 'LOGIC', period: 'daily', date: '2025-02-17' });
    await bars.getByRole('button', {name:/^Andi,/}).click();
    assert.equal(await dialog.getByRole('row').count(), 3);
    await dialog.getByRole('button', {name:'Tutup detail'}).click();
    await tab.getByRole('button', { name: 'Mingguan' }).click();
    await tab.getByLabel('Minggu WIB').selectOption({ index: 2 });
    await ready();
    assert.equal(requests.at(-1).period, 'weekly');
    assert.equal(requests.at(-1).date, '2025-02-10');
    await tab.getByRole('button', { name: 'Bulanan' }).click();
    await ready();
    assert.equal(requests.at(-1).period, 'monthly');

    const initial = await summary.innerText();
    await tab.getByLabel('Bobot DONE /mo').fill('2.5');
    failSave = true;
    await tab.getByRole('button', { name: 'Simpan Bobot' }).click();
    await tab.getByRole('alert').getByText('Penyimpanan fixture gagal.').waitFor();
    assert.equal(await summary.innerText(), initial);
    failSave = false;
    await tab.getByRole('button', { name: 'Simpan Bobot' }).click();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Bobot DONE /mo"]')?.disabled);
    await ready();
    assert.equal(changes.length, 1);
    assert.equal(await tab.getByLabel('Bobot DONE /mo').inputValue(), '2.5');
    assert.notEqual(await summary.innerText(), initial);

    await page.setViewportSize({ width: 360, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await tab.getByRole('button', { name: /poin$/ }).first().isVisible());
    failLoad = true;
    await tab.getByRole('button', { name: 'Harian' }).click();
    await tab.getByRole('alert').getByText('Data fixture belum tersedia.').waitFor();
    failLoad = false;
    await tab.getByRole('button', { name: 'Coba lagi' }).click();
    await ready();

    await page.getByRole('button', { name: 'Rekap Order' }).click();
    assert.equal(await page.getByRole('button', { name: 'Export Excel' }).isVisible(), true);
    user.role = 'ADMIN';
    await page.reload();
    await page.getByRole('button', { name: 'Performansi HD' }).click();
    await tab.getByRole('heading', { name: 'Pengaturan Bobot' }).waitFor();
    await tab.getByLabel('Bobot DONE /mo').fill('3');
    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/operations/recap/performance');
    await tab.getByRole('button', { name: 'Simpan Bobot' }).click();
    await refreshed;
    await ready();
    await page.waitForFunction(() => document.querySelector('[aria-label="Bobot DONE /mo"]')?.value === '3' &&
      !!Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Simpan Bobot' && button.disabled));
    assert.equal(changes.length, 2);

    user.role = 'HD';
    await page.reload();
    await page.getByRole('button', { name: 'Performansi HD' }).click();
    await ready();
    assert.equal(await tab.getByRole('heading', { name: 'Pengaturan Bobot' }).count(), 0);
    assert.equal(await tab.getByRole('button', { name: 'Simpan Bobot' }).count(), 0);
    sync = true;
    user.role = 'SUPER_ADMIN';
    user.modules.push('MODOROSO');
    await page.setViewportSize({ width:1440, height:1000 });
    await page.reload();
    await page.getByRole('button', { name:'Performansi HD' }).click();
    const module = tab.getByLabel('Modul performansi');
    await module.selectOption('MODOROSO');
    await ready();
    await bars.getByRole('button', { name:'Andi, 5 poin' }).click();
    await dialog.getByRole('row').filter({hasText:'MO'}).getByRole('cell').first().getByText('2').waitFor();
    await dialog.getByRole('row').filter({hasText:'DO'}).getByRole('cell').nth(1).getByText('1').waitFor();
    await dialog.getByRole('button', { name:'Tutup detail' }).click();
    await tab.getByRole('button', { name:'Monitoring dan Mapping PIC' }).click();
    await tab.getByText(/Data aktif 8 baris, kandidat 4 baris/).waitFor();
    assert.equal(await tab.getByRole('button', { name:'Setujui', exact:true }).count(),1);
    assert.equal(await tab.getByRole('button', { name:'Tolak', exact:true }).count(),1);
    const source = { link:'https://docs.google.com/spreadsheets/d/fixture12345/edit', tab:'DATA', firstHour:3, auto:false };
    await tab.getByLabel('Link Google Sheets').fill(source.link);
    await tab.getByLabel('Nama tab').fill(source.tab);
    await tab.getByLabel(/Jam awal WIB/).fill(String(source.firstHour));
    await tab.getByLabel('Auto Sync', { exact:true }).uncheck();
    const submit = async (label, action) => {
      const button = tab.getByRole('button', { name:label, exact:true });
      const response = page.waitForResponse(res => new URL(res.url()).pathname === '/api/operations/recap/performance-sync/' + action);
      await button.click();
      assert.ok((await response).ok());
      await button.and(tab.locator('button:enabled')).waitFor();
    };
    await submit('Tes Koneksi', 'test');
    await tab.getByText('Validasi sampel hingga 2.000 baris.').waitFor();
    assert.deepEqual(syncPosts, [{ action:'test', body:source }]);
    await submit('Simpan konfigurasi', 'source');
    assert.deepEqual(syncPosts, [{ action:'test', body:source }, { action:'source', body:source }]);
    await submit('Simpan Bobot MODOROSO', 'weights');
    assert.deepEqual(syncPosts, [
      { action:'test', body:source },
      { action:'source', body:source },
      { action:'weights', body:{ MODIFY:{completed:2,cancelled:1}, DISCONNECT:{completed:3,cancelled:1} } }
    ]);

    await module.selectOption('ALL');
    await ready();
    legacyEnabled = true;
    await tab.getByRole('button', { name:'Muat ulang performansi' }).click();
    const legacySection = tab.getByRole('region', { name:'Sumber bot lama', exact:true });
    await legacySection.getByRole('button', { name:'Pengaturan Bot Lama' }).click();
    const orderSource = legacySection.getByRole('form', { name:'Sumber /order' });
    await orderSource.getByLabel('Spreadsheet ID atau URL').fill('fixtureLegacyId');
    await orderSource.getByLabel('Nama tab Sheet').fill('Order Fixture');
    await orderSource.getByRole('button', { name:'Tes Koneksi' }).click();
    await orderSource.getByText(/Tes koneksi berhasil/).waitFor();
    await orderSource.getByRole('button', { name:'Simpan konfigurasi' }).click();
    await orderSource.getByText('Terkonfigurasi', { exact:true }).waitFor();
    await orderSource.getByRole('button', { name:'Sinkronisasi Manual' }).click();
    await orderSource.getByText('Hasil Berhasil').waitFor();
    await legacySection.getByRole('button', { name:'Sinkronisasi Semua' }).click();
    await legacySection.getByRole('form', { name:'Sumber /mo', exact:true }).getByRole('alert').waitFor();
    const mapping = legacySection.getByRole('region', { name:'Pemetaan nama HD bot lama' });
    await mapping.getByLabel('Nama bot lama').selectOption('ANDI BOT');
    await mapping.getByLabel('Akun HD').selectOption('10');
    await mapping.getByRole('button', { name:'Simpan Pemetaan' }).click();
    await mapping.getByRole('button', { name:'Hapus pemetaan' }).waitFor();
    await ready();
    await tab.getByLabel('Tahun').getByRole('option', { name:'2024' }).waitFor({ state:'attached' });
    assert.deepEqual(legacyPosts, [
      { action:'test', body:{ source:'order', spreadsheet:'fixtureLegacyId', tab:'Order Fixture' } },
      { action:'source', body:{ source:'order', spreadsheet:'fixtureLegacyId', tab:'Order Fixture' } },
      { action:'sync', body:{ source:'order' } },
      { action:'sync', body:{ source:'all' } },
      { action:'mapping', body:{ name:'ANDI BOT', userId:'10' } }
    ]);
    assert.equal(syncPosts.length, 3);
    const captureSettings = name => process.env.HD_PERFORMANCE_CAPTURE_DIR && legacySection.screenshot({
      path: process.env.HD_PERFORMANCE_CAPTURE_DIR + '/' + name + '.png', animations:'disabled'
    });
    await captureSettings('sumber-bot-lama-terang');
    await tab.locator('.pa-heading').evaluate(node => node.scrollIntoView({block:'start'}));
    await capture('dashboard-light');
    await tab.getByRole('list', { name:'Peringkat Performansi HD' }).getByRole('button', { name:/Andi/ }).click();
    await dialog.getByRole('row').filter({hasText:'/config_psb'}).waitFor();
    assert.equal(await dialog.getByRole('row').count(),7);
    assert.equal(await dialog.getByText('6 dari bot lama').count(),3);
    await capture('popup-light');
    await dialog.getByRole('button', {name:'Tutup detail'}).click();
    await page.getByRole('button', { name:'Gunakan mode malam' }).click();
    await captureSettings('sumber-bot-lama-gelap');
    await tab.locator('.pa-heading').evaluate(node => node.scrollIntoView({block:'start'}));
    await capture('dashboard-dark');
    await bars.getByRole('button', { name:/^Andi,/ }).click();
    await dialog.getByRole('heading', { name:'Andi', exact:true }).waitFor();
    await capture('popup-dark');
    await page.setViewportSize({ width:360,height:800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.ok(await dialog.evaluate(node => node.getBoundingClientRect().width < innerWidth));
    await capture('popup-mobile');
    await dialog.getByRole('button', {name:'Tutup detail'}).click();
    assert.ok(await legacySection.evaluate(node => node.scrollWidth <= node.clientWidth));
    await captureSettings('sumber-bot-lama-mobile');
    await tab.locator('.pa-heading').evaluate(node => node.scrollIntoView({block:'start'}));
    await capture('dashboard-mobile');
    user.role = 'ADMIN';
    user.modules = ['LOGIC_MO'];
    await page.reload();
    await page.getByRole('button', { name:'Performansi HD' }).click();
    await ready();
    assert.equal(await module.locator('option').filter({ hasText:'MODOROSO' }).count(),0);
    await tab.getByRole('button', { name:'Monitoring dan Mapping PIC' }).click();
    await tab.getByText(/Data aktif 8 baris, kandidat 4 baris/).waitFor();
    assert.equal(await tab.getByRole('button', { name:'Setujui', exact:true }).count(),0);
    assert.equal(await tab.getByRole('heading', { name:'Sumber Google Sheets' }).count(),0);
    assert.equal(await tab.getByRole('button', { name:'Pengaturan Bot Lama' }).count(),0);
    assert.deepEqual(errors, []);
    console.log('PASS: Performansi HD desktop/mobile, filters, stacked chart, empty and detail states, save/refresh, Admin/Super Admin writes and hidden settings for HD.');
  } finally {
    await browser.close();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
