const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { start } = require('./helpers/temporary-courier-mysql.cjs');
const { MysqlStore } = require('../src/courier/mysql-store');
const { beforeSendCode, uncertainRetryCode, feedbackState } = require('../src/courier/delivery-state');

test('temporary network failures keep the same FIFO delivery, back off, and leave other orders claimable', async () => {
  const fixture = await start(os.tmpdir());
  const { c, pool } = fixture;
  const botId = 'fixture';
  let now = Date.now();
  const store = new MysqlStore({ pool, botId, fifo: true, fifoRelease: true, routeFence: false, env: {}, now: () => now });
  const payload = anchor => ({ method: 'sendMessage', chat_id: '-1001', telegram_thread_id: null,
    thread_mode: 'non_topic', reply_to_message_id: anchor, text: 'fixture' });
  const state = async id => (await pool.execute('SELECT state,attempts,due_ms,conversation_seq,last_error_code FROM hd2_courier_outbox WHERE id=?', [id]))[0][0];
  const claim = async id => {
    const [delivery] = await store.claim();
    assert.equal(delivery?.delivery_id, id);
    return delivery;
  };
  const retry = (delivery, error_code = beforeSendCode, retry_after = 0) => ({
    lease_token: delivery.lease_token, result: 'retry', error_code, retry_after
  });
  const settle = (delivery, body) => store.settle(delivery.delivery_id, body);
  const sent = (delivery, id) => settle(delivery, { lease_token: delivery.lease_token, result: 'sent', telegram_message_id: id });
  try {
    await c.query('CREATE DATABASE hdwork2');
    await c.query('USE hdwork2');
    for (const sql of [...require('../ops/mysql/disposable-guard').migrationStatements(), ...require('./helpers/e2e-contracts.cjs').schemaStatements()]) await c.query(sql);
    for (const name of ['015_hdwork2_fifo_ack.review.sql', '016_fifo_release.PLAN_ONLY.sql', '017_administrative_closure.PLAN_ONLY.sql']) {
      const contents = fs.readFileSync(path.join(__dirname, '../database/manual', name), 'utf8');
      for (const sql of contents.replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await c.query(sql);
    }
    for (const anchor of ['101', '102', '103', '104', '105', '106', '107']) {
      await c.execute("INSERT INTO hd2_orders(id,bot_id,module,business_day,chat_id,message_id,status,telegram_timestamp) VALUES (?,?,'TIAL',UTC_DATE(),'-1001',?,'IN_PROGRESS',UNIX_TIMESTAMP())", [randomUUID(), botId, anchor]);
    }
    const head = await store.enqueue('order-accepted:101', payload('101'));
    const successor = await store.enqueue('done:101', payload('101'));
    let delivery = await claim(head);
    let previousLease;
    const firstAck = retry(delivery, uncertainRetryCode);
    await settle(delivery, firstAck);
    assert.deepEqual(await settle(delivery, firstAck), { duplicate: true });
    let row = await state(head);
    assert.equal(row.state, 'QUEUED');
    assert.equal(feedbackState(row), 'ANTRE');
    assert.equal(Number(row.due_ms), now + 5000);
    assert.equal(Number(row.conversation_seq), 1);

    const independent = await store.enqueue('order-accepted:102', payload('102'));
    await sent(await claim(independent), '600');
    assert.deepEqual(await store.claim(), []);
    now += 5000;
    previousLease = delivery.lease_token;
    delivery = await claim(head);
    assert.notEqual(delivery.lease_token, previousLease);
    assert.equal(delivery.attempt, 2);
    await sent(delivery, '601');
    await sent(await claim(successor), '602');

    const exhausted = await store.enqueue('order-accepted:103', payload('103'));
    for (const [index, delay] of [5000, 15000, 30000].entries()) {
      delivery = await claim(exhausted);
      assert.equal(delivery.attempt, index + 1);
      await settle(delivery, retry(delivery, uncertainRetryCode));
      row = await state(exhausted);
      assert.equal(row.state, 'QUEUED');
      assert.equal(Number(row.due_ms), now + delay);
      now += delay - 1;
      assert.deepEqual(await store.claim(), []);
      now++;
    }
    delivery = await claim(exhausted);
    assert.equal(delivery.attempt, 4);
    await settle(delivery, retry(delivery));
    row = await state(exhausted);
    assert.equal(row.state, 'DEAD');
    assert.equal(row.last_error_code, uncertainRetryCode);
    assert.equal(feedbackState(row), 'TIDAK_PASTI');
    assert.deepEqual(await store.claim(), []);

    const uncertain = await store.enqueue('order-accepted:104', payload('104'));
    delivery = await claim(uncertain);
    await settle(delivery, retry(delivery, 'NETWORK'));
    assert.equal((await state(uncertain)).state, 'DEAD');

    const limited = await store.enqueue('order-accepted:105', payload('105'));
    delivery = await claim(limited);
    await settle(delivery, retry(delivery, 'RATE_LIMIT', 42));
    assert.equal(Number((await state(limited)).due_ms), now + 42000);
    now += 42000;
    delivery = await claim(limited);
    await settle(delivery, { lease_token: delivery.lease_token, result: 'failed', error_code: 'BAD_REQUEST',
      telegram_error: { source: 'TELEGRAM_BOT_API', code: 400, description: 'Bad Request: chat not found', rejected: true } });
    const [[rejected]] = await pool.execute('SELECT state,fifo_release IS NOT NULL AS released FROM hd2_courier_outbox WHERE id=?', [limited]);
    assert.equal(rejected.state, 'DEAD');
    assert.equal(Number(rejected.released), 1);

    const legacyFifo = new MysqlStore({ pool, botId, fifo: true, fifoRelease: false, routeFence: false, env: {}, now: () => now });
    const forbidden = await store.enqueue('order-accepted:107', payload('107'));
    delivery = await claim(forbidden);
    await settle(delivery, { lease_token: delivery.lease_token, result: 'failed', error_code: 'FORBIDDEN' });
    assert.equal((await state(forbidden)).state, 'DEAD');

    const expired = await legacyFifo.enqueue('order-accepted:106', payload('106'));
    const [oldLease] = await legacyFifo.claim();
    assert.equal(oldLease.delivery_id, expired);
    now += 60000;
    assert.deepEqual(await legacyFifo.claim(), []);
    await legacyFifo.settle(expired, retry(oldLease, uncertainRetryCode));
    assert.equal((await state(expired)).state, 'DEAD');
    assert.deepEqual(await store.claim(), []);
  } finally {
    await fixture.stop();
  }
});
