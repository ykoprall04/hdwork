const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { start } = require('./helpers/temporary-courier-mysql.cjs');
const { closeOnline } = require('../src/courier/online-closure');
const { MysqlStore } = require('../src/courier/mysql-store');
const { KEY } = require('../src/courier/writer-fence');

test('online administrative closure resolves three FIFO lanes without sending stale successors', {
  skip: process.platform !== 'win32' || process.env.HD_COURIER_DISPOSABLE_NATIVE !== 'true',
  timeout: 90000
}, async () => {
  const fixture = await start(tmpdir());
  const { c, pool } = fixture;
  try {
    await c.query('CREATE DATABASE hdwork2');
    for (const file of ['004_hdwork2_courier.sql', '005_hdwork2_b2c_audit.sql', '006_hdwork2_commands.sql',
      '015_hdwork2_fifo_ack.review.sql', '016_fifo_release.PLAN_ONLY.sql', '017_administrative_closure.PLAN_ONLY.sql']) {
      const source = readFileSync(join(__dirname, '../database/manual', file), 'utf8');
      for (const sql of source.replace(/^--.*$/gm, '').split(';').map(part => part.trim()).filter(Boolean))
        await c.query(sql);
    }
    await c.query('ALTER TABLE hd2_orders ADD version INT NOT NULL DEFAULT 2');
    await c.query('ALTER TABLE hd2_audit MODIFY inbox_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL');
    await c.execute("INSERT INTO hd2_courier_lanes VALUES ('fixture',?,5)", [KEY]);
    const plan = { kind: 'HDWORK2_ONLINE_FIFO_CLOSURE', decisionId: randomUUID(), operator: 'Fixture', botId: 'fixture', lanes: [] };
    const originals = [];
    async function notification(lane, seq, state) {
      const id = randomUUID();
      const dead = state === 'DEAD';
      await c.execute(`INSERT INTO hd2_courier_outbox
         (id,bot_id,idem_key,payload_hash,payload,state,attempts,last_error_code,due_ms,
          conversation_key,conversation_seq,fifo_order_id,last_ack_hash)
         VALUES (?,'fixture',?,REPEAT('a',64),?,?,?,?,0,?,?,?,?)`,
      [id, id, JSON.stringify(lane.payload), state, Number(dead), dead ? 'NETWORK' : null,
        lane.key, seq, lane.order, dead ? 'b'.repeat(64) : null]);
      return id;
    }
    for (let index = 1; index <= 3; index++) {
      const order = randomUUID(), key = String(index).repeat(64), chat = '-100' + index;
      await c.execute(`INSERT INTO hd2_orders
        (id,bot_id,module,business_day,chat_id,message_id,status,telegram_timestamp)
        VALUES (?,'fixture','TIAL','2026-01-01',?,'10','DONE',UNIX_TIMESTAMP()-60)`, [order, chat]);
      await c.execute("INSERT INTO hd2_courier_lanes VALUES ('fixture',?,4)", [key]);
      const lane = { order, key, payload: { method: 'sendMessage', chat_id: chat, thread_mode: 'non_topic',
        telegram_thread_id: null, reply_to_message_id: '10', text: 'SYNTHETIC' } };
      originals.push(lane);
      const head = await notification(lane, 1, 'DEAD');
      const successors = [await notification(lane, 2, 'QUEUED'), await notification(lane, 3, 'QUEUED')];
      plan.lanes.push({ head, successors });
    }
    const protectedRows = async () => {
      const [orders] = await c.query('SELECT id,status,version FROM hd2_orders ORDER BY id');
      const [inbox] = await c.query('SELECT id,state,attempts FROM hd2_courier_inbox ORDER BY id');
      const [other] = await c.query("SELECT id,state,last_error_code,fifo_release FROM hd2_courier_outbox WHERE bot_id='other'");
      return { orders, inbox, other };
    };
    await c.query("INSERT INTO hd2_courier_inbox(id,bot_id,update_id,payload_hash,payload,due_ms) VALUES (UUID(),'fixture',1,REPEAT('a',64),'{}',0)");
    await c.query("INSERT INTO hd2_courier_outbox(id,bot_id,idem_key,payload_hash,payload,state,due_ms) VALUES (UUID(),'other','legacy',REPEAT('a',64),'{}','DEAD',0)");
    const preserved = await protectedRows();
    const store = new MysqlStore({ pool, botId: 'fixture', env: {}, fifo: true, fifoRelease: true });
    assert.deepEqual(await store.claim(), []);
    const dry = await closeOnline(pool, { plan });
    assert.equal(dry.dryRun, true);
    const apply = () => closeOnline(pool, { plan, dryRun: false, expected: dry.fingerprint });
    const holder = await pool.getConnection();
    try {
      await holder.beginTransaction();
      await holder.execute('SELECT id FROM hd2_courier_outbox WHERE id=? FOR UPDATE', [plan.lanes[0].successors[0]]);
      await assert.rejects(apply(), { code: 'ER_LOCK_NOWAIT' });
    } finally {
      await holder.rollback();
      holder.release();
    }
    await c.execute("UPDATE hd2_courier_outbox SET state='SENDING',attempts=1 WHERE id=?", [plan.lanes[0].successors[0]]);
    await assert.rejects(apply(), { code: 'ONLINE_SUCCESSOR_CLAIMED' });
    await c.execute("UPDATE hd2_courier_outbox SET state='QUEUED',attempts=0 WHERE id=?", [plan.lanes[0].successors[0]]);
    await c.execute("UPDATE hd2_courier_lanes SET next_seq=5 WHERE bot_id='fixture' AND conversation_key=?", [originals[0].key]);
    await assert.rejects(apply(), { code: 'ONLINE_LANE_ALLOCATOR_CHANGED' });
    await c.execute("UPDATE hd2_courier_lanes SET next_seq=4 WHERE bot_id='fixture' AND conversation_key=?", [originals[0].key]);
    await c.execute("UPDATE hd2_orders SET version=3 WHERE id=?", [originals[0].order]);
    await assert.rejects(apply(), { code: 'ONLINE_FINGERPRINT_CHANGED' });
    await c.execute("UPDATE hd2_orders SET version=2 WHERE id=?", [originals[0].order]);
    await c.query("CREATE TRIGGER reject_online_audit BEFORE INSERT ON hd2_audit FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture audit failure'");
    await assert.rejects(apply(), { code: 'ER_SIGNAL_EXCEPTION' });
    await c.query('DROP TRIGGER reject_online_audit');
    assert.deepEqual(await closeOnline(pool, { plan }), dry);
    assert.equal((await apply()).duplicate, false);
    assert.equal((await apply()).duplicate, true);
    const [[counts]] = await c.query(`SELECT SUM(state='DEAD' AND last_error_code='NETWORK') AS heads,
      SUM(state='DEAD' AND administrative_closure IS NOT NULL AND attempts=0) AS closed,
      SUM(fifo_release IS NOT NULL) AS released, SUM(telegram_message_id IS NOT NULL) AS sent
      FROM hd2_courier_outbox WHERE bot_id='fixture'`);
    assert.deepEqual(Object.values(counts).map(Number), [3, 6, 9, 0]);
    const [[audit]] = await c.query("SELECT COUNT(*) AS n FROM hd2_audit WHERE action='COURIER_ONLINE_FIFO_DISPOSITION'");
    assert.equal(Number(audit.n), 9);
    assert.deepEqual(await protectedRows(), preserved);
    const future = await notification(originals[0], 4, 'QUEUED');
    const later = await notification(originals[0], 5, 'QUEUED');
    const [claim] = await store.claim(10);
    assert.equal(claim.delivery_id, future);
    assert.deepEqual(await store.claim(10), []);
    // A synthetic ACK exercises FIFO without any Telegram request.
    await store.settle(future, { lease_token: claim.lease_token, result: 'sent', telegram_message_id: '100' });
    assert.deepEqual((await store.claim(10)).map(row => row.delivery_id), [later]);
  } finally {
    await fixture.stop();
  }
});
