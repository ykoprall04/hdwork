const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { configuration, readSource } = require('../src/performance-sync/legacy-sheets');
const { change, monitoring } = require('../src/performance-sync/legacy');

const sources = {
  order: ['B', 'M', 'N', 'Timestamp', 'STATUS', 'DICEK OLEH', 'ACTCOMP'],
  mo: ['B', 'O', 'P', 'TANGGAL', 'STATUS', 'PETUGAS', 'DONE'],
  config_psb: ['A', 'S', 'X', 'Timestamp', 'Status', 'Petugas Done', 'SELESAI']
};

test('legacy sheets use fixed read-only ranges, normalized statuses and strictly validated WIB dates', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'legacy-sheets-fixture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const key = join(dir, 'key.json');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  await writeFile(key, JSON.stringify({ client_email: 'fixture@example.invalid', private_key: privateKey }));
  const config = configuration({ spreadsheet: 'legacyFixtureID', tab: "Bot's data" });
  assert.deepEqual(config, configuration({ spreadsheet:'https://docs.google.com/spreadsheets/d/legacyFixtureID/edit#gid=0', tab:"Bot's data" }));
  assert.throws(() => configuration({ spreadsheet:'https://wrong.invalid/legacyFixtureID', tab:'Data' }), { statusCode:400 });
  for (const [command, definition] of Object.entries(sources)) {
    await t.test(command, async subtest => {
      const [dateCol,statusCol,nameCol,dateHeader,statusHeader,nameHeader,status] = definition;
      let calls = 0;
      subtest.mock.method(globalThis, 'fetch', async (raw, options) => {
        calls++;
        const url = new URL(raw);
        if (url.hostname === 'oauth2.googleapis.com') {
          assert.equal(options.method, 'POST');
          const claim = JSON.parse(Buffer.from(options.body.get('assertion').split('.')[1], 'base64url'));
          assert.equal(claim.scope, 'https://www.googleapis.com/auth/spreadsheets.readonly');
          return Response.json({ access_token:'fixture' });
        }
        assert.equal(url.hostname, 'sheets.googleapis.com');
        assert.equal(options.method, undefined);
        assert.equal(options.headers.Authorization, 'Bearer fixture');
        if (!url.pathname.endsWith('batchGet')) return Response.json({ sheets:[{ properties:{ title:config.tab, gridProperties:{ rowCount:10 } } }] });
        assert.equal(url.searchParams.get('valueRenderOption'), 'UNFORMATTED_VALUE');
        assert.equal(url.searchParams.get('dateTimeRenderOption'), 'SERIAL_NUMBER');
        const ranges = url.searchParams.getAll('ranges');
        const header = ranges[0].endsWith('1');
        const start = header ? 1 : 2, end = header ? 1 : 10;
        assert.deepEqual(ranges, [dateCol,statusCol,nameCol].map(column => "'Bot''s data'!" + column + start + ':' + column + end));
        const rows = header ? [[dateHeader, statusHeader, nameHeader]] : [
          [46082.5, status, ' Sari   Indah '],
          ['01/03/2026 23:59:59', ' ' + status.toLowerCase() + ' ', 'sari indah'],
          ['2026-02-28T17:00:00Z', status, 'SARI\tINDAH'],
          ['2026-03-01 12:00', 'LAIN', 'Sari Indah'],
          ['31/02/2026', status, 'Sari'],
          ['2026-03-01 24:00', status, 'Sari'],
          ['2026-03-01', status, '   '],
          ['2026-03-01', status, 103],
          ['', '', '']
        ];
        return Response.json({ valueRanges: ranges.map((_, index) => ({ values: rows.map(row => [row[index]]) })) });
      });
      const { connect } = require('../src/performance-sync/sheets');
      assert.deepEqual(await readSource(command, config, Infinity, () => connect(key)), {
        rows:[['2026-03-01','SARI INDAH',3]], counts:{ valid:3, skipped:5, ignoredStatus:1, invalidDate:2, invalidName:2 }
      });
      assert.equal(calls, 4);
    });
  }
});

test('invalid header or sheet access yields a safe error and no candidate', async () => {
  const input = configuration({ spreadsheet:'legacyFixtureID', tab:'Data' });
  await assert.rejects(readSource('mo', input, 2001, async () => async (_source, _limit, { scanner }) =>
    scanner(async () => [[['not expected']], [['STATUS']], [['PETUGAS']]], 2)), /Header/);
  await assert.rejects(readSource('mo', input, 2001, async () => async (_source, _limit, { scanner }) =>
    scanner(async start => start === 1 ? [[['TANGGAL']], [['STATUS']], [['PETUGAS']]] : [], 2)), /tidak lengkap/);
  await assert.rejects(readSource('mo', input, Infinity, async () => { throw Error('private-key-fixture'); }),
    { message:'Google Sheets gagal dibaca. Periksa ID, tab, akses akun layanan, dan koneksi.' });
});

test('legacy settings, connection test, sync and mapping require Super Admin before any I/O', async () => {
  for (const role of ['HD', 'ADMIN', 'SHOW_ONLY']) {
    await assert.rejects(monitoring(null, { role }), { statusCode:403 });
    for (const action of ['source', 'test', 'sync', 'mapping']) {
      await assert.rejects(change(null, { role }, 'fixture', action, { source:'all' }, assert.fail), { statusCode:403 });
    }
  }
});
