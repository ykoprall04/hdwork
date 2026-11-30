const { randomUUID, createHash } = require('node:crypto');
const { fail } = require('../operations/policy');

const lockName = 'hdwork2.performance-sync';
const audit = (db, actor, action, detail) => db.execute(
  'INSERT INTO hd2_audit(id,action,user_id,detail) VALUES (?,?,?,?)',
  [randomUUID(), action, actor, JSON.stringify(detail)]
);
const state = async (db, lock = false) => {
  const [[row]] = await db.query(
    'SELECT c.*,a.new_count AS active_count,a.checksum AS active_checksum FROM hd2_ps_config c LEFT JOIN hd2_ps_run a ON a.id=c.active_id WHERE c.id=1' + (lock ? ' FOR UPDATE' : '')
  );
  return row;
};
async function retryLock(work) {
  for (let attempt = 0; ; attempt++) {
    try { return await work(); }
    catch (error) {
      if (attempt === 2 || !['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'].includes(error.code)) throw error;
      await new Promise(resolve => setTimeout(resolve, 200 * 2 ** attempt));
    }
  }
}
async function transaction(db, fn) {
  return retryLock(async () => {
    await db.beginTransaction();
    try {
      const result = await fn();
      await db.commit();
      return result;
    } catch (error) {
      await db.rollback();
      throw error;
    }
  });
}
async function batch(db, sql, rows) {
  for (let i = 0; i < rows.length; i += 500) {
    await retryLock(() => db.query(sql, [rows.slice(i, i + 500)]));
  }
}
const hour = 3600000;
const slot = (time, firstHour) => Math.floor((time + (7 - firstHour) * hour) / (6 * hour));
const hold = (oldCount, newCount) => newCount === 0 || (oldCount > 0 && newCount <= oldCount / 2);
const picHash = pic => createHash('sha256').update(pic).digest('hex');

// Keep active and pending data outside the retention policy. Stage cleanup
// one batch per invocation so a large snapshot cannot monopolize MySQL.
async function prune(db) {
  const [[obsolete]] = await db.query(`SELECT r.id FROM hd2_ps_run r JOIN hd2_ps_config c ON c.id=1
    WHERE r.finished_at < UTC_TIMESTAMP() - INTERVAL 1 DAY AND r.state IN ('FAILED','APPLIED','REJECTED')
      AND NOT (r.id <=> c.active_id) AND NOT (r.id <=> c.pending_id)
      AND (EXISTS (SELECT 1 FROM hd2_ps_detail d WHERE d.snapshot_id=r.id)
        OR EXISTS (SELECT 1 FROM hd2_ps_count a WHERE a.snapshot_id=r.id COLLATE utf8mb4_0900_ai_ci))
    ORDER BY r.finished_at LIMIT 1`);
  if (obsolete) {
    await db.execute('DELETE FROM hd2_ps_detail WHERE snapshot_id=? LIMIT 500', [obsolete.id]);
    await db.execute('DELETE FROM hd2_ps_count WHERE snapshot_id=? LIMIT 500', [obsolete.id]);
  }
  await db.query(`DELETE FROM hd2_ps_run WHERE finished_at < UTC_TIMESTAMP() - INTERVAL 30 DAY AND state<>'PENDING'
    AND id NOT IN (SELECT active_id FROM hd2_ps_config WHERE active_id IS NOT NULL)
    AND NOT EXISTS (SELECT 1 FROM hd2_ps_detail d WHERE d.snapshot_id=hd2_ps_run.id)
    AND NOT EXISTS (SELECT 1 FROM hd2_ps_count a WHERE a.snapshot_id=hd2_ps_run.id COLLATE utf8mb4_0900_ai_ci) LIMIT 100`);
}
async function run(pool, connect, now = Date.now()) {
  const db = await pool.getConnection();
  let locked = false, job;
  try {
    const [[result]] = await db.execute('SELECT GET_LOCK(?,0) AS acquired', [lockName]);
    locked = result.acquired === 1;
    if (!locked) return;
    const config = await state(db);
    await db.query("UPDATE hd2_ps_run SET state='FAILED',finished_at=UTC_TIMESTAMP(3),error_message='Proses sinkronisasi berhenti.' WHERE state='RUNNING'");
    if (!config.sheet_id || config.pending_id) { await prune(db); return; }
    const currentSlot = slot(now, config.first_hour);
    job = await transaction(db, async () => {
      const latest = await state(db, true);
      if (latest.version !== config.version || latest.pending_id) return;
      const [[queued]] = await db.query("SELECT id FROM hd2_ps_run WHERE state='QUEUED' ORDER BY created_at LIMIT 1 FOR UPDATE");
      if (!queued && (!config.auto_sync || Number(config.last_slot ?? -1) >= currentSlot)) return;
      const id = queued?.id ?? randomUUID();
      if (queued) await db.execute("UPDATE hd2_ps_run SET state='RUNNING',started_at=UTC_TIMESTAMP(3) WHERE id=?", [id]);
      else {
        await db.execute("INSERT INTO hd2_ps_run(id,state,started_at) VALUES (?,'RUNNING',UTC_TIMESTAMP(3))", [id]);
        await db.execute('UPDATE hd2_ps_config SET last_slot=? WHERE id=1 AND version=?', [currentSlot, config.version]);
      }
      return id;
    });
    if (!job) { await prune(db); return; }
    const read = await connect();
    const snapshot = await read({ sheetId: config.sheet_id, tab: config.tab_name });
    const { rows, checksum, counts } = snapshot;
    const oldCount = Number(config.active_count || 0);
    const unchanged = checksum === config.active_checksum;
    if (!unchanged) {
      const grouped = new Map();
      for (const [, type, datel, sto, status, pic, date] of rows) {
        const key = JSON.stringify([date, pic, datel, sto, type, status]);
        grouped.set(key, (grouped.get(key) || 0) + 1);
      }
      await batch(db, 'INSERT INTO hd2_ps_detail VALUES ?', rows.map((row, i) => [job, i, ...row]));
      await batch(db, 'INSERT INTO hd2_ps_count VALUES ?', Array.from(grouped, ([key, quantity], i) => [job, i, ...JSON.parse(key), quantity]));
    }
    await transaction(db, async () => {
      const latest = await state(db, true);
      if (latest.version !== config.version || latest.pending_id) throw Error('Konfigurasi sumber berubah saat sinkronisasi.');
      const held = !unchanged && hold(oldCount, rows.length);
      if (!unchanged && !held) await activate(db, job);
      if (held) await db.execute('UPDATE hd2_ps_config SET pending_id=? WHERE id=1', [job]);
      await db.execute('UPDATE hd2_ps_run SET state=?,finished_at=UTC_TIMESTAMP(3),checksum=?,old_count=?,new_count=?,counts=? WHERE id=?',
        [unchanged ? 'UNCHANGED' : held ? 'PENDING' : 'APPLIED', checksum, oldCount, rows.length, JSON.stringify(counts), job]);
    });
  } catch (error) {
    if (job) await db.execute("UPDATE hd2_ps_run SET state='FAILED',finished_at=UTC_TIMESTAMP(3),error_message=? WHERE id=? AND state='RUNNING'",
      [error.code ? 'Kesalahan penyimpanan atau konfigurasi sinkronisasi.' : (
        ['Konfigurasi sumber berubah saat sinkronisasi.', 'Tab Google Sheets tidak ditemukan.', 'Posisi atau header kolom Google Sheets tidak cocok.', 'Google Sheets tidak dapat dihubungi.', 'Akses Google Sheets ditolak atau sumber tidak ditemukan.'].includes(error.message)
          ? error.message : 'Sinkronisasi gagal. Periksa konfigurasi server.'), job]);
    throw error;
  } finally {
    try {
      if (locked) await db.execute('SELECT RELEASE_LOCK(?)', [lockName]);
    } catch {
      db.destroy();
    } finally {
      db.release();
    }
  }
}
async function activate(db, id) {
  const [pics] = await db.execute("SELECT DISTINCT pic FROM hd2_ps_count WHERE snapshot_id=? AND pic<>''", [id]);
  for (let i = 0; i < pics.length; i += 500) {
    await db.query('INSERT IGNORE INTO hd2_ps_pic(pic_hash,pic) VALUES ?', [pics.slice(i, i + 500).map(({ pic }) => [picHash(pic), pic])]);
  }
  await db.execute('UPDATE hd2_ps_config SET active_id=?,pending_id=NULL WHERE id=1', [id]);
}
async function decide(db, actor, id, approve) {
  const config = await state(db, true);
  if (config.pending_id !== id || !id) throw fail(409, 'Kandidat snapshot sudah berubah.');
  if (approve) await activate(db, id);
  else await db.query('UPDATE hd2_ps_config SET pending_id=NULL WHERE id=1');
  const [[counts]] = await db.execute('SELECT old_count,new_count FROM hd2_ps_run WHERE id=?', [id]);
  const decision = approve ? 'APPLIED' : 'REJECTED';
  await db.execute('UPDATE hd2_ps_run SET state=?,finished_at=UTC_TIMESTAMP(3) WHERE id=?', [decision, id]);
  await audit(db, actor, 'PERFORMANCE_SYNC_SNAPSHOT_DECISION', { id, decision, ...counts });
}
async function countsFor(db, start, end) {
  const [rows] = await db.execute(`SELECT p.user_id id,r.order_type,r.order_status,SUM(r.quantity) count
    FROM hd2_ps_config c JOIN hd2_ps_count r ON r.snapshot_id=c.active_id COLLATE utf8mb4_0900_ai_ci
    JOIN hd2_ps_pic p ON p.pic_hash=SHA2(r.pic,256)
    WHERE c.id=1 AND r.order_date>=? AND r.order_date<? AND BINARY r.order_status IN ('COMPWORK','CANCLWORK') AND p.user_id IS NOT NULL
    GROUP BY p.user_id,r.order_type,r.order_status`, [start, end]);
  const [years] = await db.query('SELECT DISTINCT YEAR(r.order_date) year FROM hd2_ps_config c JOIN hd2_ps_count r ON r.snapshot_id=c.active_id COLLATE utf8mb4_0900_ai_ci WHERE c.id=1');
  return { rows, years };
}
module.exports = { run, state, transaction, audit, decide, countsFor, slot, hold };
