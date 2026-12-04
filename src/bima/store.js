'use strict';

const {lookupKey, settings, ACTIVE_STATUSES, SCOPE} = require('./contract');
const json = value => typeof value === 'string' || Buffer.isBuffer(value) ? JSON.parse(value) : value;
const stateTable = 'hd2_bima_state';
const snapshotTable = 'hd2_bima_snapshot';
const changeWindow = 10 * 60_000;

function state(row) {
  return {
    config: settings(json(row.settings)), completedAt: Number(row.completed_ms) || null,
    metrics: json(row.metrics), failure: row.failure_code,
    failedAt: Number(row.failure_ms) || null, retryAt: Number(row.retry_ms)
  };
}

function currentChange(change, now) {
  return typeof change?.from === 'string' && Number.isSafeInteger(change?.at) &&
    change.at <= now && now - change.at < changeWindow ? change : undefined;
}

function changesFor(orders, before, now) {
  const previous = new Map(before.map(order => [order.number, order]));
  return orders.map(order => {
    const prior = previous.get(order.number);
    const change = prior?.status && prior.status !== order.status ? {from: prior.status, at: now} : currentChange(prior?.change, now);
    return change ? {...order, change} : order;
  });
}

function createStore({readPool, writePool}) {
  return {
    async state() {
      const [[row]] = await readPool().execute('SELECT * FROM hd2_bima_state WHERE id=1');
      return state(row);
    },
    async scope() {
      const [rows] = await readPool().execute('SELECT sc_in FROM hd2_orders WHERE ' + SCOPE);
      const keys = new Set(rows.map(row => lookupKey(row.sc_in)).filter(Boolean));
      return {orders: rows.length, keys: [...keys].sort()};
    },
    async configure(config) {
      await writePool().execute('UPDATE hd2_bima_state SET settings=? WHERE id=1', [JSON.stringify(config)]);
    },
    async fail(code, now, retryAt) {
      await writePool().execute('UPDATE hd2_bima_state SET failure_code=?,failure_ms=?,retry_ms=? WHERE id=1', [code, now, retryAt]);
    },
    async publish(coverage, metrics, now, allowed) {
      // The coordinator serializes publications. Read the old snapshot with
      // the existing read identity before starting the atomic replacement.
      const [previousRows] = await readPool().execute('SELECT lookup_key,workorders FROM ' + snapshotTable);
      const previous = new Map(previousRows.map(row => [row.lookup_key, json(row.workorders)]));
      const connection = await writePool().getConnection();
      try {
        await connection.beginTransaction();
        await connection.execute('DELETE FROM hd2_bima_snapshot');
        const rows = Object.entries(coverage);
        for (let offset = 0; offset < rows.length; offset += 100) {
          const batch = rows.slice(offset, offset + 100);
          await connection.execute('INSERT INTO hd2_bima_snapshot (lookup_key,workorders) VALUES ' + batch.map(()=> '(?,?)').join(','),
            batch.flatMap(([key, orders]) => [key, JSON.stringify(changesFor(orders, previous.get(key) || [], now))]));
        }
        await connection.execute('UPDATE hd2_bima_state SET completed_ms=?,metrics=?,failure_code=NULL,failure_ms=NULL,retry_ms=0 WHERE id=1',
          [now, JSON.stringify(metrics)]);
        if (!allowed()) throw new Error('BIMA_WINDOW_CLOSED');
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }
  };
}

function eligible(row) {
  return row.module === 'TIAL' && row.command === 'order' && ACTIVE_STATUSES.includes(row.status) && row.telegram_timestamp != null;
}

async function attachSnapshot(pool, rows, data, now = Date.now(), statusFor) {
  const eligibleRows = rows.flatMap((row, index) => eligible(row) ? [{index, key: lookupKey(row.sc_in)}] : []);
  const keys = [...new Set(eligibleRows.map(row => row.key).filter(Boolean))];
  if (!eligibleRows.length && !statusFor) return;
  let snapshots = new Map(), stale = false, status;
  try {
    if (keys.length || statusFor) {
      const match = keys.length ? 's.lookup_key IN (' + keys.map(() => '?').join(',') + ')' : 'FALSE';
      const [results] = await pool.execute(
        'SELECT s.lookup_key,s.workorders,c.completed_ms,c.failure_code,c.failure_ms,c.settings,c.metrics FROM ' + stateTable + ' c LEFT JOIN ' + snapshotTable +
        ' s ON ' + match + ' WHERE c.id=1', keys);
      snapshots = new Map(results.filter(row => row.lookup_key !== null).map(row => [row.lookup_key, json(row.workorders)]));
      if (results[0]) {
        const stored = state(results[0]);
        status = statusFor?.(stored, now);
        stale = Boolean((stored.failure && stored.failedAt >= stored.completedAt) || !stored.config.enabled ||
          now - stored.completedAt > stored.config.interval * 120_000 ||
          ['FAILED','ACCESS_DENIED','LOGIN_REQUIRED'].includes(status?.state));
      }
    }
  } catch {
    // Snapshot storage is optional for the order workflow.
    snapshots = new Map();
  }
  for (const {key,index} of eligibleRows) {
    const workorders = snapshots.get(key);
    data[index].bima = {
      state: !key ? 'unsupported' : !workorders ? 'unavailable' : workorders.length ? 'found' : 'empty',
      stale: Boolean(workorders && stale), workorders: (workorders || []).map(({number,status,change}) => ({
        number,status,...(currentChange(change, now) ? {change: {from: change.from, at: change.at}} : {})
      }))
    };
  }
  return status ?? (statusFor ? {state:'FAILED', completedAt:null} : undefined);
}

module.exports = {createStore, attachSnapshot, eligible};
