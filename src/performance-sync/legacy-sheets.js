const { date, source, connect } = require('./sheets');
const { fail } = require('../operations/policy');

const definitions = {
  order: { module: 'TIAL', status: 'ACTCOMP', ranges: [['B', 'Timestamp'], ['M', 'STATUS'], ['N', 'DICEK OLEH']] },
  mo: { module: 'LOGIC_MO', status: 'DONE', ranges: [['B', 'TANGGAL'], ['O', 'STATUS'], ['P', 'PETUGAS']] },
  config_psb: { module: 'LOGIC_PSB', status: 'SELESAI', ranges: [['A', 'Timestamp'], ['S', 'Status'], ['X', 'Petugas Done']] }
};
const sources = Object.keys(definitions);
const normalize = value => typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ').toUpperCase() : '';
const agent = value => {
  const name = normalize(value);
  const formulaError = /^#(?:N\/A|REF!|VALUE!|DIV\/0!|NAME\?|NUM!|NULL!|ERROR!)$/;
  return name && [...name].length <= 160 && !formulaError.test(name) && !/[\p{Cc}\p{Cf}]/u.test(name) ? name : null;
};

function configuration(body) {
  const spreadsheet = typeof body?.spreadsheet === 'string' ? body.spreadsheet.trim() : '';
  const tab = typeof body?.tab === 'string' ? body.tab.trim() : '';
  try {
    const link = /^[\w-]{10,}$/.test(spreadsheet) ? 'https://docs.google.com/spreadsheets/d/' + spreadsheet : spreadsheet;
    const config = source(link, tab);
    if (config.sheetId.length > 128) throw Error();
    return config;
  } catch {
    throw fail(400, 'ID atau URL Spreadsheet dan nama tab harus valid.');
  }
}

function businessDate(value) {
  if (typeof value === 'number') return date(value);
  if (typeof value !== 'string') return null;
  const match = /^(?:(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})(?<separator>[/-])(\d{1,2})\k<separator>(\d{4}))(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(value.trim());
  if (!match) return null;
  const [, isoYear, isoMonth, isoDay, localDay, , localMonth, localYear, h = '0', m = '0', s = '0', zone] = match;
  const [year, month, day] = [isoYear ?? localYear, isoMonth ?? localMonth, isoDay ?? localDay].map(Number);
  const timestamp = Date.UTC(year, month - 1, day, +h, +m, +s);
  const parsed = new Date(timestamp);
  if (year < 1900 || parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 ||
      parsed.getUTCDate() !== day || +h > 23 || +m > 59 || +s > 59) return null;
  // Sheets serials and zone-free strings are local WIB wall time.
  let wib = timestamp;
  if (zone) {
    const hours = zone === 'Z' ? 0 : Number(zone.slice(1, 3));
    const minutes = zone === 'Z' ? 0 : Number(zone.slice(4));
    if (hours > 23 || minutes > 59) return null;
    const sign = zone.startsWith('-') ? -1 : 1;
    wib += (420 - sign * (hours * 60 + minutes)) * 60000;
  }
  const key = new Date(wib).toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(key) ? key : null;
}

async function scan(definition, read, lastRow) {
  const validationError = () => fail(400, 'Respons Google Sheets tidak lengkap.');
  if (!Number.isSafeInteger(lastRow) || lastRow < 1) throw validationError();
  const columns = async (from, to) => {
    const batch = await read(from, to);
    if (batch.length !== definition.ranges.length || !batch.every(Array.isArray)) throw validationError();
    return batch;
  };
  const header = await columns(1, 1);
  if (!definition.ranges.every(([, name], index) => normalize(header[index]?.[0]?.[0]) === normalize(name))) {
    throw fail(400, 'Header atau posisi kolom Google Sheets tidak sesuai.');
  }
  const counts = { valid: 0, skipped: 0, ignoredStatus: 0, invalidDate: 0, invalidName: 0 };
  const daily = new Map();
  for (let start = 2; start <= lastRow; start += 2000) {
    const batch = await columns(start, Math.min(lastRow, start + 1999));
    const length = Math.max(...batch.map(column => column.length));
    for (let index = 0; index < length; index++) {
      const [timestamp, status, name] = batch.map(column => column[index]?.[0] ?? '');
      if ([timestamp, status, name].every(value => value === '')) continue;
      if (normalize(status) !== definition.status) counts.ignoredStatus++;
      else {
        const day = businessDate(timestamp), person = agent(name);
        if (!day) { counts.invalidDate++; continue; }
        if (!person) { counts.invalidName++; continue; }
        counts.valid++;
        const key = day + '|' + person;
        if (!daily.has(key)) daily.set(key, [day, person, 0]);
        daily.get(key)[2]++;
      }
    }
  }
  counts.skipped = counts.ignoredStatus + counts.invalidDate + counts.invalidName;
  return { rows: [...daily.values()], counts };
}

async function readSource(key, config, limit, openSheets = connect) {
  const definition = definitions[key];
  try {
    const read = await openSheets();
    return await read(config, limit, { ranges: definition.ranges, scanner: (range, lastRow) => scan(definition, range, lastRow) });
  } catch (error) {
    if (error.publicMessage) throw error;
    throw fail(400, 'Google Sheets gagal dibaca. Periksa ID, tab, akses akun layanan, dan koneksi.');
  }
}

module.exports = { definitions, sources, agent, configuration, readSource };
