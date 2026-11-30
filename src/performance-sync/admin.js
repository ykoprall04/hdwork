const { randomUUID } = require('node:crypto');
const { admin } = require('../system/policy');
const { fail, uuid } = require('../operations/policy');
const { digest } = require('../access/service');
const { state, transaction, audit, decide } = require('./store');
const { connect, source } = require('./sheets');

async function monitoring(db, user) {
  admin(user);
  const config = await state(db);
  const [history] = await db.query(`SELECT r.id,r.state,DATE_FORMAT(r.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') created_at,DATE_FORMAT(r.started_at,'%Y-%m-%dT%H:%i:%s.%fZ') started_at,DATE_FORMAT(r.finished_at,'%Y-%m-%dT%H:%i:%s.%fZ') finished_at,r.old_count,r.new_count,r.counts,r.error_message,u.name actor
    FROM hd2_ps_run r LEFT JOIN users u ON u.id=r.actor
    WHERE r.created_at >= UTC_TIMESTAMP() - INTERVAL 30 DAY OR r.id IN (SELECT pending_id FROM hd2_ps_config)
    ORDER BY (r.id <=> ?) DESC, r.created_at DESC LIMIT 30`, [config.pending_id]);
  const [pics] = await db.query('SELECT p.pic_hash id,p.pic,p.user_id FROM hd2_ps_pic p ORDER BY p.pic');
  const [[last]] = await db.query("SELECT DATE_FORMAT(MAX(finished_at),'%Y-%m-%dT%H:%i:%s.%fZ') at FROM hd2_ps_run WHERE state NOT IN ('RUNNING','QUEUED')");
  const [people] = await db.query("SELECT id,name FROM users WHERE role='HD' AND is_active=TRUE ORDER BY name,id");
  const now = Date.now(), step = 21600000, anchor = (config.first_hour - 7) * 3600000;
  const pending = config.pending_id && history.find(row => row.id === config.pending_id);
  return {
    source: user.role === 'SUPER_ADMIN' && config.sheet_id ? { link: 'https://docs.google.com/spreadsheets/d/' + config.sheet_id, tab: config.tab_name } : undefined,
    firstHour: config.first_hour, auto: Boolean(config.auto_sync), configured: Boolean(config.sheet_id),
    next: config.auto_sync ? new Date(anchor + (Math.floor((now - anchor) / step) + 1) * step).toISOString() : null,
    history, pending, pics, people, last: last.at, activeId: config.active_id,
    busy: history.some(row => ['RUNNING','QUEUED'].includes(row.state))
  };
}
async function change(pool, user, token, action, body, openSheets = connect) {
  const superOnly = ['source', 'test', 'decision'].includes(action);
  admin(user, superOnly);
  let nextSource, validation;
  if (['source', 'test'].includes(action)) {
    try {
      nextSource = source(body?.link, body?.tab);
      const read = await openSheets();
      validation = (await read(nextSource, 2001)).counts;
    } catch {
      throw fail(400, 'Sumber tidak valid. Periksa link, tab, akses akun layanan dan header tujuh kolom.');
    }
    if (action === 'test') return { validation };
    if (!Number.isInteger(body.firstHour) || body.firstHour < 0 || body.firstHour > 23 || typeof body.auto !== 'boolean') throw fail();
  }
  const db = await pool.getConnection();
  try {
    return await transaction(db, async () => {
      const [[actor]] = await db.execute('SELECT role,is_active FROM users WHERE id=? FOR SHARE', [user.id]);
      admin(actor, superOnly);
      if (!actor.is_active) throw fail(403);
      const [[session]] = await db.execute('SELECT token_hash FROM hd2_sessions WHERE token_hash=? AND user_id=? AND revoked=FALSE AND expires_at>UTC_TIMESTAMP(3) FOR SHARE', [digest(token), user.id]);
      if (!session) throw fail(401);
      const config = await state(db, true);
      if (action === 'source') {
        if (config.pending_id) throw fail(409, 'Tinjau kandidat snapshot terlebih dahulu.');
        await db.execute('UPDATE hd2_ps_config SET sheet_id=?,tab_name=?,first_hour=?,auto_sync=?,last_slot=IF(? AND ?,last_slot,NULL),version=version+1 WHERE id=1',
          [nextSource.sheetId, nextSource.tab, body.firstHour, body.auto, body.firstHour === config.first_hour, body.auto === Boolean(config.auto_sync)]);
        await audit(db, user.id, 'PERFORMANCE_SYNC_SOURCE_CHANGED', { schedule: body.firstHour, auto: body.auto });
        return { validation };
      }
      if (action === 'sync') {
        const [[active]] = await db.query("SELECT id FROM hd2_ps_run WHERE state IN ('QUEUED','RUNNING') LIMIT 1 FOR UPDATE");
        if (!config.sheet_id || config.pending_id || active) throw fail(409, 'Sinkronisasi tidak tersedia saat ini.');
        await db.execute("INSERT INTO hd2_ps_run(id,state,actor) VALUES (?,'QUEUED',?)", [randomUUID(), user.id]);
      } else if (action === 'decision') {
        if (typeof body?.approve !== 'boolean') throw fail();
        await decide(db, user.id, uuid(body.id), body.approve);
      } else if (action === 'mapping') {
        const { id, userId } = body ?? {};
        if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id) || userId !== null && !/^[1-9]\d{0,19}$/.test(String(userId))) throw fail();
        if (userId !== null) {
          const [[target]] = await db.execute("SELECT id FROM users WHERE id=? AND role='HD' AND is_active=TRUE FOR SHARE", [userId]);
          if (!target) throw fail();
        }
        const [[before]] = await db.execute('SELECT user_id FROM hd2_ps_pic WHERE pic_hash=? FOR UPDATE', [id]);
        if (!before) throw fail(404);
        if (before.user_id !== null && userId !== null && String(before.user_id) !== String(userId)) throw fail(409, 'Lepas alias dari akun sebelumnya terlebih dahulu.');
        await db.execute('UPDATE hd2_ps_pic SET user_id=? WHERE pic_hash=?', [userId,id]);
        await audit(db,user.id,'PERFORMANCE_SYNC_PIC_CHANGED',{id,before:before.user_id,after:userId});
      } else if (action === 'weights') {
        const valid = value => typeof value === 'number' && value >= 0 && value <= 10000 && /^\d+(\.\d{1,2})?$/.test(String(value));
        const types = ['MODIFY','DISCONNECT'];
        if (!types.every(type => valid(body?.[type]?.completed) && valid(body?.[type]?.cancelled))) throw fail();
        const [before] = await db.query('SELECT * FROM hd2_ps_weight ORDER BY order_type FOR UPDATE');
        for (const type of types) await db.execute('UPDATE hd2_ps_weight SET completed=?,cancelled=? WHERE order_type=?', [body[type].completed,body[type].cancelled,type]);
        await audit(db,user.id,'PERFORMANCE_SYNC_WEIGHTS_CHANGED',{before,after:Object.fromEntries(types.map(type=>[type,body[type]]))});
      } else throw fail(404);
      return { success: true };
    });
  } finally {
    db.release();
  }
}
module.exports = { monitoring, change };
