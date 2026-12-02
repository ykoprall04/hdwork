const { admin } = require('../system/policy');
const { fail } = require('../operations/policy');
const { run } = require('../operations/transaction-gate');
const { digest } = require('../access/service');
const { audit, transaction } = require('./store');
const { definitions, sources, agent, configuration, readSource } = require('./legacy-sheets');

const enabled = () => process.env.HDWORK2_LEGACY_PERFORMANCE_ENABLED === 'true';
const publicError = error => error.publicMessage || 'Snapshot gagal disimpan. Coba kembali.';
const lockName = key => 'hdwork2.performance-legacy.' + key;
const write = (db, work) => run(() => transaction(db, work));
let syncing = false;

async function authorized(db, user, token) {
  const [[actor]] = await db.execute('SELECT role,is_active FROM users WHERE id=? FOR SHARE', [user.id]);
  admin(actor, true);
  if (!actor.is_active) throw fail(403);
  const [[session]] = await db.execute(
    'SELECT token_hash FROM hd2_sessions WHERE token_hash=? AND user_id=? AND revoked=FALSE AND expires_at>UTC_TIMESTAMP(3) FOR SHARE',
    [digest(token), user.id]
  );
  if (!session) throw fail(401);
}

async function withSource(pool, key, work) {
  const db = await pool.getConnection();
  let locked = false;
  try {
    const [[row]] = await db.execute('SELECT GET_LOCK(?,0) AS acquired', [lockName(key)]);
    locked = Number(row.acquired) === 1;
    if (!locked) throw fail(409, 'Sumber sedang disinkronkan atau dikonfigurasi.');
    return await work(db);
  } finally {
    if (locked) {
      try {
        const [[row]] = await db.execute('SELECT RELEASE_LOCK(?) AS released', [lockName(key)]);
        if (Number(row.released) !== 1) db.destroy();
      } catch { db.destroy(); }
    }
    db.release();
  }
}

async function monitoring(db, user) {
  admin(user, true);
  const [settings] = await db.query(`SELECT command,sheet_id AS spreadsheet,tab_name AS tab,result,
    DATE_FORMAT(last_attempt_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS lastAttempt,
    DATE_FORMAT(last_success_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS lastSuccess
    FROM hd2_legacy_perf_source`);
  const [aliases] = await db.query(`SELECT names.agent_name AS name,m.user_id AS userId
    FROM (SELECT DISTINCT agent_name FROM hd2_legacy_perf_count
          UNION SELECT agent_name FROM hd2_legacy_perf_mapping) names
    LEFT JOIN hd2_legacy_perf_mapping m ON m.agent_name=names.agent_name
    ORDER BY names.agent_name`);
  const [people] = await db.query("SELECT id,name FROM users WHERE role='HD' AND is_active=TRUE ORDER BY name,id");
  return { sources: settings, aliases, people };
}

async function sync(pool, user, token, key, openSheets) {
  return withSource(pool, key, async db => {
    const config = await transaction(db, async () => {
      await authorized(db, user, token);
      const [[row]] = await db.execute('SELECT sheet_id AS sheetId,tab_name AS tab FROM hd2_legacy_perf_source WHERE command=?', [key]);
      if (!row?.sheetId) throw fail(409, 'Sumber belum dikonfigurasi.');
      return row;
    });
    let snapshot;
    try {
      snapshot = await readSource(key, config, Infinity, openSheets);
      await write(db, async () => {
        await authorized(db, user, token);
        // These aggregates are the active snapshot. InnoDB readers see one
        // committed version, and a failed insert rolls back the delete too.
        await db.execute('DELETE FROM hd2_legacy_perf_count WHERE command=?', [key]);
        for (let index = 0; index < snapshot.rows.length; index += 500) {
          const rows = snapshot.rows.slice(index, index + 500).map(row => [key, ...row]);
          await db.query('INSERT INTO hd2_legacy_perf_count(command,business_day,agent_name,completed) VALUES ?', [rows]);
        }
        await db.execute(`UPDATE hd2_legacy_perf_source
          SET last_attempt_at=UTC_TIMESTAMP(3),last_success_at=UTC_TIMESTAMP(3),result=? WHERE command=?`,
        [JSON.stringify({ status: 'APPLIED', counts: snapshot.counts }), key]);
        await audit(db, user.id, 'LEGACY_PERFORMANCE_SYNC_APPLIED', { source: key, ...snapshot.counts });
      });
      return { status: 'APPLIED' };
    } catch (error) {
      if ([401, 403].includes(error.statusCode) || error.code === 'WEB_DRAINING') throw error;
      const result = { status: 'FAILED', error: publicError(error), counts: snapshot?.counts };
      await write(db, async () => {
        await authorized(db, user, token);
        await db.execute('UPDATE hd2_legacy_perf_source SET last_attempt_at=UTC_TIMESTAMP(3),result=? WHERE command=?',
          [JSON.stringify(result), key]);
        await audit(db, user.id, 'LEGACY_PERFORMANCE_SYNC_FAILED', { source: key, ...result });
      });
      return result;
    }
  });
}

async function change(pool, user, token, action, body, openSheets) {
  admin(user, true);
  if (action === 'mapping') {
    const name = agent(body?.name), userId = body?.userId;
    if (!name || userId !== null && !/^[1-9]\d{0,19}$/.test(String(userId))) throw fail();
    const db = await pool.getConnection();
    try {
      return await write(db, async () => {
        await authorized(db, user, token);
        const [[before]] = await db.execute('SELECT user_id FROM hd2_legacy_perf_mapping WHERE agent_name=? FOR UPDATE', [name]);
        if (userId === null) {
          await db.execute('DELETE FROM hd2_legacy_perf_mapping WHERE agent_name=?', [name]);
        } else {
          const [[target]] = await db.execute("SELECT id FROM users WHERE id=? AND role='HD' AND is_active=TRUE FOR SHARE", [userId]);
          const [[alias]] = await db.execute('SELECT 1 FROM hd2_legacy_perf_count WHERE agent_name=? LIMIT 1', [name]);
          if (!target || !alias && !before) throw fail();
          await db.execute('INSERT INTO hd2_legacy_perf_mapping(agent_name,user_id) VALUES (?,?) ON DUPLICATE KEY UPDATE user_id=?',
            [name, userId, userId]);
        }
        await audit(db, user.id, 'LEGACY_PERFORMANCE_MAPPING_CHANGED', { name, before: before?.user_id ?? null, after: userId });
        return { success: true };
      });
    } finally { db.release(); }
  }

  const key = body?.source;
  if (typeof key !== 'string' || !Object.hasOwn(definitions, key) && !(action === 'sync' && key === 'all')) throw fail();
  if (action === 'sync') {
    // The operational writer pool has two connections. Keep one available
    // for Web work while a manual request waits on Google.
    if (syncing) throw fail(409, 'Sinkronisasi bot lama masih berjalan.');
    syncing = true;
    try {
      if (key !== 'all') return { results: { [key]: await sync(pool, user, token, key, openSheets) } };
      const results = {};
      for (const source of sources) {
        try { results[source] = await sync(pool, user, token, source, openSheets); }
        catch (error) {
          if ([401, 403].includes(error.statusCode) || error.code === 'WEB_DRAINING') throw error;
          results[source] = { status: 'FAILED', error: publicError(error) };
        }
      }
      return { results };
    } finally { syncing = false; }
  }
  if (action === 'test') return { validation: (await readSource(key, configuration(body), 2001, openSheets)).counts };
  if (action !== 'source') throw fail(404);
  const config = configuration(body);
  return withSource(pool, key, db => write(db, async () => {
    await authorized(db, user, token);
    await db.execute('UPDATE hd2_legacy_perf_source SET sheet_id=?,tab_name=? WHERE command=?', [config.sheetId, config.tab, key]);
    await audit(db, user.id, 'LEGACY_PERFORMANCE_SOURCE_CHANGED', { source: key });
    return { success: true };
  }));
}

async function countsFor(db, selected, allowed, yearModules, start, end) {
  const rows = await grouped(selected, allowed, 'm.user_id AS id,c.command,SUM(c.completed) AS count',
    'AND c.business_day>=? AND c.business_day<? GROUP BY m.user_id,c.command', [start, end]);
  const years = await grouped(sources, yearModules, 'DISTINCT YEAR(c.business_day) AS year', '', []);
  return { rows, years };

  async function grouped(commands, modules, projection, range, params) {
    const keys = sources.filter(key => commands.includes(key) && modules.includes(definitions[key].module));
    if (!keys.length) return [];
    const [result] = await db.execute(`SELECT ${projection} FROM hd2_legacy_perf_count c
      JOIN hd2_legacy_perf_mapping m ON m.agent_name=c.agent_name
      JOIN users u ON u.id=m.user_id
      WHERE c.command IN (${keys.map(() => '?').join(',')}) AND u.role='HD' AND u.is_active=TRUE ${range}`, [...keys, ...params]);
    return result;
  }
}

module.exports = { enabled, monitoring, change, countsFor };
