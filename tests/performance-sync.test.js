const test = require('node:test');
const assert = require('node:assert/strict');
const { source, scan, date } = require('../src/performance-sync/sheets');
const { slot, hold } = require('../src/performance-sync/store');

test('validates seven column headers and keeps duplicate WONUM and blank PIC', async () => {
  const headers = ['WONUM', 'CRMORDERTYPE', 'DATEL BARU', 'STO', 'STATUS UPDATE (OTOMATIS)', 'PIC', 'TANGGAL ORDER'];
  const row = ['WO1','MODIFY','A','B','COMPWORK','',46000];
  const input = [row, row, [...row.slice(0, 6), '#VALUE!'], ['WO2','DISCONNECT','A','B','QUEUED','Dewi',46001.9], ['WO3','NEW','','','','',1]];
  const read = entries => async start => start === 1 ? headers.map(name => [[name]]) : headers.map((_, index) => entries.map(row => [row[index]]));
  const result = await scan(read(input), 6);
  assert.deepEqual(result.counts, {read:5,modify:3,disconnect:1,ignored:1,invalidDate:1,processed:3});
  assert.deepEqual(result.rows[0], result.rows[1]);
  assert.equal(result.rows[0][5], '');
  assert.equal(result.rows.at(-1)[4], 'QUEUED');
  assert.equal(result.rows.at(-1)[6], date(46001));
  assert.equal(result.checksum, (await scan(read([...input].reverse()), 6)).checksum);
  assert.notEqual(result.checksum, (await scan(read(input.slice(1)), 5)).checksum);
  await assert.rejects(scan(async () => [], 1), /header/);
  assert.throws(() => source('https://docs.google.com.evil.example/spreadsheets/d/abcdefghijk', 'Sheet'));
  assert.equal(date('01/12/2026'), null);
});
test('WIB schedule boundaries and 50 percent hold', () => {
  const midnight = Date.parse('2026-11-30T00:00:00Z');
  for (const utcHour of [2, 8, 14, 20]) {
    const time = midnight + utcHour * 3600000;
    assert.equal(slot(time, 9), slot(time - 1, 9) + 1);
  }
  assert.equal(hold(100, 50), true);
  assert.equal(hold(100, 51), false);
  assert.equal(hold(0, 0), true);
  assert.equal(hold(0, 1), false);
});
