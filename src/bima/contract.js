'use strict';

const PAGE_SIZE = 10;
const BATCH_SIZE = 23;
const DEFAULT_SETTINGS = Object.freeze({enabled: false, start: '07:30', stop: '22:00', interval: 10});
const ACTIVE_STATUSES = ['WAITING','IN_PROGRESS'];
const SCOPE = "access_module='TIAL' AND command='order' AND telegram_timestamp IS NOT NULL AND status IN (" +
  ACTIVE_STATUSES.map(status => "'" + status + "'").join(',') + ")";

class BimaError extends Error {
  constructor(code, retryAt = 0) {
    super(code);
    this.code = code;
    this.retryAt = retryAt;
  }
}

function lookupKey(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (/^(?:DGPS|LP|FMC)[0-9]+$/.test(key) && key.length <= 100) return key;
  return /^(DGPS[0-9]{21})-AOi[0-9][0-9a-f]{21}$/.exec(key)?.[1] ?? null;
}

function minutes(value) {
  if (typeof value !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

function settings(value) {
  if (typeof value?.enabled !== 'boolean' || !(minutes(value.start) < minutes(value.stop)) ||
      !Number.isInteger(value.interval) || value.interval < 1 || value.interval > 240) {
    throw Object.assign(new Error('Jadwal BIMA tidak valid'), {statusCode: 400, publicMessage: 'Gunakan jam mulai sebelum jam berhenti dan interval 1–240 menit.'});
  }
  const {enabled, start, stop, interval} = value;
  return {enabled, start, stop, interval};
}

const jakarta = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'});
function windowFor(config, now) {
  const [hour, minute, second] = jakarta.format(now).split(':').map(Number);
  const midnight = now - ((hour * 60 + minute) * 60 + second) * 1000 - now % 1000;
  const start = midnight + minutes(config.start) * 60_000;
  const end = midnight + minutes(config.stop) * 60_000;
  return {active: config.enabled && now >= start && now < end, start, end, nextStart: now < start ? start : start + 86_400_000};
}

function validWorkorder(row) {
  return typeof row?.number === 'string' && row.number.trim() === row.number && /^[!-~]{1,64}$/.test(row.number) &&
    typeof row.status === 'string' && row.status.trim() === row.status && /^[^\p{C}]{1,64}$/u.test(row.status) &&
    typeof row.statusDate === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,9})?$/.test(row.statusDate);
}

function readPage(body, page, expected) {
  if (body && (Object.hasOwn(body,'code') || Object.hasOwn(body,'message'))) throw new BimaError('UPSTREAM_APPLICATION');
  const {workorders, recordsTotal, recordsFiltered, totalPages} = body || {};
  const counts = [recordsTotal, recordsFiltered, totalPages];
  const pages = Math.ceil(recordsFiltered / PAGE_SIZE);
  if (!Array.isArray(workorders) || counts.some(v => !Number.isSafeInteger(v) || v < 0) ||
      recordsFiltered > recordsTotal || (totalPages !== pages && !(pages === 0 && totalPages === 1)) ||
      page > Math.max(totalPages, 1) || workorders.length !== Math.min(PAGE_SIZE, recordsFiltered - (page - 1) * PAGE_SIZE) ||
      (expected && counts.some((v,index) => v !== expected[index]))) throw new BimaError('INVALID_PAGINATION');
  return {workorders, counts, pages: Math.max(totalPages, 1)};
}

async function collect(keys, search, signal) {
  const coverage = Object.fromEntries(keys.map(key => [key, []]));
  const seen = new Set();
  let requests = 0;
  for (let offset = 0; offset < keys.length; offset += BATCH_SIZE) {
    const batch = keys.slice(offset, offset + BATCH_SIZE);
    const allowed = new Set(batch);
    let counts;
    for (let page = 1; ; page++) {
      signal?.throwIfAborted();
      const result = readPage(await search(batch, page, signal), page, counts);
      counts = result.counts;
      requests++;
      for (const source of result.workorders) {
        const key = source?.c_channelid_tsel;
        const row = {number: source?.c_wonum, status: source?.c_status, statusDate: source?.c_statusdate};
        if (!allowed.has(key) || !validWorkorder(row) || seen.has(row.number)) throw new BimaError('INVALID_WORKORDER');
        seen.add(row.number);
        coverage[key].push(row);
      }
      if (page === result.pages) break;
    }
  }
  signal?.throwIfAborted();
  return {coverage, requests};
}

module.exports = {PAGE_SIZE, BATCH_SIZE, DEFAULT_SETTINGS, ACTIVE_STATUSES, SCOPE, BimaError, lookupKey, settings, windowFor, validWorkorder, collect};
