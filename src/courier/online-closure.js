const { randomUUID } = require('node:crypto');
const { hash } = require('./administrative-closure');
const { enter } = require('./writer-fence');

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const fail = code => Object.assign(Error(code), { code });
const decode = value => typeof value === 'string' ? JSON.parse(value) : value;

function validate(plan) {
  if (plan?.kind !== 'HDWORK2_ONLINE_FIFO_CLOSURE' || !uuid.test(plan.decisionId ?? '') ||
      !/^[A-Za-z0-9_.@-]{1,64}$/.test(plan.operator ?? '') ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(plan.botId ?? '') ||
      !Array.isArray(plan.lanes) || plan.lanes.length !== 3) throw fail('ONLINE_ALLOWLIST_REJECTED');
  const ids = [];
  for (const lane of plan.lanes) {
    if (!Array.isArray(lane?.successors) || lane.successors.length !== 2) throw fail('ONLINE_ALLOWLIST_REJECTED');
    ids.push(lane.head, ...lane.successors);
  }
  if (ids.some(id => typeof id !== 'string' || !uuid.test(id)) || new Set(ids).size !== 9)
    throw fail('ONLINE_ALLOWLIST_REJECTED');
  return ids.sort();
}

const select = `SELECT q.id,q.state,q.attempts,q.last_error_code AS errorCode,
  q.conversation_key AS laneKey,q.conversation_seq AS seq,q.fifo_order_id AS orderId,
  o.status AS orderStatus,o.version AS orderVersion,q.payload_hash AS payloadHash,
  q.lease_until_ms AS leaseUntil,q.lease_token IS NOT NULL AS hasLease,
  q.telegram_message_id IS NOT NULL AS hasTelegramId,q.last_ack_hash IS NOT NULL AS hasAck,
  q.administrative_closure AS closure,q.fifo_release AS releaseMarker
  FROM hd2_courier_outbox q JOIN hd2_orders o ON o.id=q.fifo_order_id
   AND o.bot_id=q.bot_id
   AND o.chat_id=JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.chat_id'))
   AND o.message_id=JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.reply_to_message_id'))
   AND o.thread_id<=>NULLIF(JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.telegram_thread_id')),'null')`;

async function closeOnline(pool, { plan, dryRun = true, expected } = {}) {
  const ids = validate(plan);
  if (typeof dryRun !== 'boolean' || (!dryRun && !sha.test(expected ?? '')))
    throw fail('ONLINE_FINGERPRINT_REQUIRED');
  const seal = hash(plan);
  const c = await pool.getConnection();
  try {
    if (dryRun) await c.query('SET TRANSACTION READ ONLY');
    await c.beginTransaction();
    const [[identity]] = await c.query('SELECT DATABASE() AS db');
    if (identity.db !== 'hdwork2') throw fail('WRONG_DATABASE');
    if (!dryRun) await enter(c, plan.botId);
    const [rows] = await c.execute(select + ' WHERE q.bot_id=? AND q.id IN (' +
      ids.map(() => '?').join(',') + ') ORDER BY q.id' + (dryRun ? '' : ' FOR UPDATE NOWAIT'), [plan.botId, ...ids]);
    if (rows.length !== ids.length) throw fail('ONLINE_ORIGIN_OR_COHORT_CHANGED');
    const byId = new Map(rows.map(row => [row.id, row]));
    const laneKeys = new Set();
    const dispositions = [];
    for (const lane of plan.lanes) {
      const chain = [lane.head, ...lane.successors].map(id => byId.get(id));
      const [head] = chain;
      if (!head.laneKey || laneKeys.has(head.laneKey) || head.state !== 'DEAD' ||
          head.errorCode !== 'NETWORK' || Number(head.attempts) !== 1 || !Number(head.hasAck) || head.closure)
        throw fail('ONLINE_HEAD_CHANGED');
      laneKeys.add(head.laneKey);
      for (const [index, row] of chain.entries()) {
        if (row.laneKey !== head.laneKey || row.orderId !== head.orderId ||
            Number(row.seq) !== index + 1 || Number(row.hasTelegramId)) throw fail('ONLINE_LANE_CHANGED');
        if (index && (Number(row.attempts) !== 0 || Number(row.hasLease) ||
            row.leaseUntil != null || Number(row.hasAck) || row.errorCode))
          throw fail('ONLINE_SUCCESSOR_CLAIMED');
        const release = decode(row.releaseMarker), closure = decode(row.closure);
        if (release || closure) {
          if (release?.decisionId !== plan.decisionId || release?.allowlistSha256 !== seal ||
              !sha.test(release?.fingerprint ?? '') || row.state !== 'DEAD' ||
              (index && (closure?.type !== 'ABANDONED_BY_OPERATOR' ||
                closure.decisionId !== plan.decisionId || closure.fingerprint !== release.fingerprint)))
            throw fail('ONLINE_DISPOSITION_CONFLICT');
        } else if (row.orderStatus !== 'DONE' || (index && row.state !== 'QUEUED')) {
          throw fail('ONLINE_ORDER_OR_STATE_CHANGED');
        }
        dispositions.push(release?.fingerprint ?? null);
      }
    }
    const applied = dispositions.filter(Boolean);
    if (applied.length && (applied.length !== ids.length || new Set(applied).size !== 1))
      throw fail('ONLINE_PARTIAL_DISPOSITION');
    if (!applied.length) {
      // Lock allocation as well as claim. No older notification beyond the
      // allowlist may become eligible as a side effect of releasing the lane.
      for (const laneKey of [...laneKeys].sort()) {
        const [[lane]] = await c.execute(
          'SELECT next_seq FROM hd2_courier_lanes WHERE bot_id=? AND conversation_key=?' +
          (dryRun ? '' : ' FOR UPDATE NOWAIT'), [plan.botId, laneKey]);
        if (Number(lane?.next_seq) !== 4) throw fail('ONLINE_LANE_ALLOCATOR_CHANGED');
      }
    }
    // MySQL clients may return BIGINTs as strings or numbers.
    const fingerprint = applied[0] ?? hash({ seal, rows: rows.map(row => ({
      ...row, attempts: Number(row.attempts), seq: String(row.seq), orderVersion: String(row.orderVersion),
      leaseUntil: row.leaseUntil == null ? null : String(row.leaseUntil),
      hasLease: Number(row.hasLease), hasTelegramId: Number(row.hasTelegramId), hasAck: Number(row.hasAck)
    })) });
    if (!dryRun && expected !== fingerprint) throw fail('ONLINE_FINGERPRINT_CHANGED');
    if (!dryRun && !applied.length) {
      const at = new Date().toISOString();
      for (const row of rows) {
        const head = Number(row.seq) === 1;
        const release = { source: 'MANUAL', operator: plan.operator, reason: 'ONLINE_CLOSE_WITHOUT_SEND',
          at, late: false, decisionId: plan.decisionId, allowlistSha256: seal, fingerprint };
        const closure = head ? null : { type: 'ABANDONED_BY_OPERATOR', operator: plan.operator,
          reason: 'SUPERSEDED_BY_CURRENT_ORDER_STATE', at, decisionId: plan.decisionId,
          originalState: 'QUEUED', fifoReleased: true, fingerprint };
        const [updated] = await c.execute(`UPDATE hd2_courier_outbox
          SET state='DEAD',fifo_release=?,administrative_closure=?
          WHERE bot_id=? AND id=? AND state=? AND fifo_release IS NULL AND administrative_closure IS NULL`,
        [JSON.stringify(release), closure && JSON.stringify(closure), plan.botId, row.id, row.state]);
        if (updated.affectedRows !== 1) throw fail('ONLINE_UPDATE_CONFLICT');
        await c.execute("INSERT INTO hd2_audit(id,action,detail) VALUES (?,'COURIER_ONLINE_FIFO_DISPOSITION',?)",
          [randomUUID(), JSON.stringify({ outboxId: row.id, head, release, closure })]);
      }
    }
    if (dryRun) await c.rollback(); else await c.commit();
    return { dryRun, fingerprint, allowlistSha256: seal, duplicate: Boolean(applied.length),
      closedSuccessors: 6, preservedNetworkHeads: 3, releasedLanes: 3 };
  } catch (error) {
    await c.rollback();
    throw error;
  } finally {
    c.release();
  }
}

module.exports = { closeOnline };
