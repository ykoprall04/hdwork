const { createSign, createHash } = require('node:crypto');
const { readFile } = require('node:fs/promises');

const columns = Object.entries({ B: 'WONUM', C: 'CRMORDERTYPE', F: 'DATEL BARU', G: 'STO', BK: 'STATUS UPDATE (OTOMATIS)', BO: 'PIC', BT: 'TANGGAL ORDER' });
const day = 86400000;
function source(link, tab) {
  const match = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]{10,})(?:[/?#]|$)/.exec(link);
  if (!match || typeof tab !== 'string' || !tab.trim() || tab.length > 100 || /[\x00-\x1f]/.test(tab)) throw Error('Link atau nama tab tidak valid.');
  return { sheetId: match[1], tab };
}
function date(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 2 || value >= 2958466) return null;
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * day).toISOString().slice(0, 10);
}
async function json(url, options) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30000) });
      if (response.ok) return await response.json();
      if (response.status < 500 && response.status !== 429) throw Object.assign(Error('Akses Google Sheets ditolak atau sumber tidak ditemukan.'), { permanent: true });
    } catch (error) {
      if (error.permanent) throw error;
    }
    if (attempt === 2) throw Error('Google Sheets tidak dapat dihubungi.');
    await new Promise(resolve => setTimeout(resolve, 500 * 2 ** attempt));
  }
}
async function connect(file = process.env.HDWORK2_PERFORMANCE_GOOGLE_KEY_FILE) {
  const credentials = JSON.parse(await readFile(file, 'utf8'));
  const url = 'https://oauth2.googleapis.com/token';
  const now = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const assertion = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({
    iss: credentials.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud: url, iat: now, exp: now + 3600
  });
  const signature = createSign('RSA-SHA256').update(assertion).sign(credentials.private_key, 'base64url');
  const { access_token: token } = await json(url, { method: 'POST', body: new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: assertion + '.' + signature
  }) });
  if (!token) throw Error('Autentikasi Google Sheets gagal.');
  return async ({ sheetId, tab }, maxRows = Infinity, { ranges = columns, scanner = scan } = {}) => {
    const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheetId);
    const headers = { Authorization: 'Bearer ' + token };
    const metadata = await json(base + '?fields=sheets(properties(title,gridProperties(rowCount)))', { headers });
    const sheet = metadata.sheets?.find(item => item.properties.title === tab);
    if (!sheet) throw Error('Tab Google Sheets tidak ditemukan.');
    const read = async (start, end) => {
      const query = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
      for (const [column] of ranges) query.append('ranges', "'" + tab.replaceAll("'", "''") + "'!" + column + start + ':' + column + end);
      const result = await json(base + '/values:batchGet?' + query, { headers });
      return result.valueRanges.map(range => range.values || []);
    };
    return scanner(read, Math.min(maxRows, sheet.properties.gridProperties.rowCount));
  };
}
async function scan(read, lastRow) {
  const header = await read(1, 1);
  if (!columns.every(([, name], i) => header[i]?.[0]?.[0] === name)) throw Error('Posisi atau header kolom Google Sheets tidak cocok.');
  const rows = [], counts = { read: 0, modify: 0, disconnect: 0, ignored: 0, invalidDate: 0, processed: 0 };
  const hashes = [];
  for (let start = 2; start <= lastRow; start += 2000) {
    const batch = await read(start, Math.min(lastRow, start + 1999));
    const size = Math.max(...batch.map(col => col.length));
    for (let i = 0; i < size; i++) {
      const raw = batch.map(col => col[i]?.[0] ?? '');
      if (raw.every(value => value === '')) continue;
      counts.read++;
      const type = String(raw[1]).trim().toUpperCase();
      if (!['MODIFY', 'DISCONNECT'].includes(type)) { counts.ignored++; continue; }
      counts[type.toLowerCase()]++;
      const orderDate = date(raw[6]);
      if (!orderDate) { counts.invalidDate++; continue; }
      const row = raw.slice(0, 6).map(value => String(value));
      row[1] = type;
      row.push(orderDate);
      rows.push(row);
      hashes.push(createHash('sha256').update(JSON.stringify(row)).digest('hex'));
    }
  }
  counts.processed = rows.length;
  const checksum = createHash('sha256');
  for (const hash of hashes.sort()) checksum.update(hash);
  return { rows, counts, checksum: checksum.digest('hex') };
}
module.exports = { source, scan, date, connect };
