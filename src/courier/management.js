const { randomUUID } = require('node:crypto');
const { fail, uuid, hash } = require('../operations/policy');
const { digest } = require('../access/service');
const { enter } = require('./writer-fence');
const { eligible } = require('./route-fence');
const { predicate } = require('./fifo-release');
const { bots: writerBots } = require('../config/courier-writer');
const { boundary } = require('./activation-boundary');

const queues = { outgoing: 'hd2_courier_outbox', incoming: 'hd2_courier_inbox' };
const conflict = message => fail(409, message);
const json = value => typeof value === 'string' ? JSON.parse(value) : value;
const date = column => `DATE_FORMAT(${column},'%Y-%m-%dT%H:%i:%s.%fZ')`;
const priorHold = `EXISTS (SELECT 1 FROM hd2_courier_outbox prior WHERE prior.bot_id=hd2_courier_outbox.bot_id
  AND prior.conversation_key=hd2_courier_outbox.conversation_key
  AND prior.conversation_seq<hd2_courier_outbox.conversation_seq
  AND prior.state='DEAD' AND prior.fifo_release IS NULL)`;
const destination = direction => direction === 'outgoing' ? '$.chat_id' : '$.event.chat_id';
const closedMarker = table => `COALESCE(${table}.state='DEAD' AND JSON_UNQUOTE(JSON_EXTRACT(${table}.administrative_closure,'$.type'))='ABANDONED_BY_OPERATOR' AND JSON_TYPE(JSON_EXTRACT(${table}.administrative_closure,'$.operator'))='STRING' AND JSON_UNQUOTE(JSON_EXTRACT(${table}.administrative_closure,'$.operator'))<>'',FALSE)`;
const closed = closedMarker('q');
const released = column => `COALESCE(JSON_TYPE(${column})='OBJECT',FALSE)`;
// mysql2 returns SQL integer expressions as strings with bigNumberStrings enabled.
const flag = value => Number(value)===1;
const queueFlags = row => ({...row,closed:Number(flag(row.closed)),released:Number(flag(row.released))});
const outgoingAvailable = (row, now) => !row.telegram_message_id && !(Number(row.lease_until_ms)>now);
function confirmedRateLimit(row) {
  const rejection=json(row.telegram_error);
  return row.last_error_code==='RATE_LIMIT' && Boolean(row.last_ack_hash) && rejection?.code===429 && rejection.rejected===true;
}
const projected = direction => `q.id,q.bot_id AS botId,q.state,q.attempts,q.last_error_code AS errorCode,
  ${date('q.created_at')} AS createdAt,o.sc_in AS orderNumber,o.status AS orderStatus,o.id AS orderId,
  u.name AS hdName,JSON_UNQUOTE(JSON_EXTRACT(q.payload,'${destination(direction)}')) AS destination,
  ${direction === 'outgoing' ? `COALESCE((SELECT a.action FROM hd2_audit a WHERE a.order_id=o.id AND JSON_UNQUOTE(JSON_EXTRACT(a.detail,'$.outboxId'))=q.id ORDER BY a.created_at DESC LIMIT 1),CONVERT(q.idem_key USING utf8mb4)) AS messageKey,${released('q.fifo_release')} AS released,q.conversation_seq AS sequence` : "JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.event.kind')) AS messageKey,0 AS released,NULL AS sequence"},
  JSON_UNQUOTE(JSON_EXTRACT(q.payload,'${direction === 'outgoing' ? '$.telegram_thread_id' : '$.event.telegram_thread_id'}')) AS thread,
  ${closed} AS closed`;
const joins = direction => ` FROM ${queues[direction]} q LEFT JOIN hd2_orders o ON o.bot_id=q.bot_id AND ${direction === 'outgoing'
  ? "o.chat_id=JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.chat_id')) AND o.message_id=JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.reply_to_message_id'))"
  : "o.chat_id=JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.event.chat_id')) AND o.message_id=JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.event.message_id'))"} LEFT JOIN users u ON u.id=COALESCE(o.final_user_id,o.owner_user_id)`;
function queue(direction) {
  if (!Object.hasOwn(queues, direction)) throw fail();
  return queues[direction];
}

function conditions(direction, input) {
  const active = direction === 'outgoing' ? "('QUEUED','SENDING','DEAD')" : "('PENDING','DEAD')";
  const done = direction === 'outgoing' ? `q.state='SENT' OR (q.state='DEAD' AND ${released('q.fifo_release')})` : "q.state IN ('PROCESSED','IGNORED')";
  const completed = `(${closed} OR ${done})`;
  const filters = [input.history === 'true' ? completed : `q.state IN ${active} AND NOT ${completed}`];
  const args = [];
  if (input.status) {
    if (!['SENT','DEAD','QUEUED','SENDING','PENDING','PROCESSED','IGNORED','CLOSED'].includes(input.status)) throw fail();
    if (input.status === 'CLOSED') filters.push(closed);
    else { filters.push('q.state=? AND NOT '+closed); args.push(input.status); }
  }
  if (input.bot) {
    if (typeof input.bot !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(input.bot)) throw fail();
    filters.push('q.bot_id=?'); args.push(input.bot);
  }
  if (input.age) {
    if (!['1','7','30'].includes(input.age)) throw fail();
    filters.push('q.created_at<=TIMESTAMPADD(DAY,?,UTC_TIMESTAMP(3))'); args.push(-Number(input.age));
  }
  if (input.search) {
    if (typeof input.search !== 'string' || input.search.length > 100) throw fail();
    filters.push(`(LOCATE(?,q.id)>0 OR LOCATE(?,o.sc_in)>0 OR LOCATE(?,o.id)>0 OR LOCATE(?,JSON_UNQUOTE(JSON_EXTRACT(q.payload,'${direction === 'outgoing' ? '$.text' : '$.event.text'}')))>0)`);
    args.push(...Array(4).fill(input.search));
  }
  return { where: ' WHERE ' + filters.join(' AND '), args };
}

async function audit(c,actor,action,id,direction,row) {
  await c.execute('INSERT INTO hd2_audit(id,actor_id,action,detail) VALUES (?,?,?,?)',
    [randomUUID(),String(actor),'COURIER_WEB_'+action.toUpperCase(),JSON.stringify({outboxId:id,direction,originalState:row.state,attempts:row.attempts})]);
}

function createManagement({ readPool, writePool, env = process.env }) {
  const transactional = async fn => {
    const c = await writePool().getConnection();
    try { await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED'); await c.beginTransaction(); const result = await fn(c); await c.commit(); return result; }
    catch (e) {
      await c.rollback();
      if (['ER_LOCK_NOWAIT','ER_LOCK_DEADLOCK','ER_LOCK_WAIT_TIMEOUT'].includes(e.code)) throw conflict('Antrean sedang diproses. Muat ulang dan coba lagi.');
      throw e;
    } finally { c.release(); }
  };

  async function status() {
    const routing = env.HDWORK2_SHARED_GROUPS_ENABLED === 'true';
    const fence = routing ? eligible(queues.incoming,true) : '';
    const outboxFence = routing ? eligible(queues.outgoing) : '';
    const ready = `(NOT ${priorHold} ${outboxFence})`;
    const outboxClosed=closedMarker(queues.outgoing);
    const [[[out]], [[incoming]], [workers]] = await Promise.all([
      readPool().execute(`SELECT COUNT(CASE WHEN state='SENT' THEN 1 END) AS sent,
        COUNT(CASE WHEN state='SENDING' OR (state='QUEUED' AND ${ready}) THEN 1 END) AS active,
        COUNT(CASE WHEN (state='DEAD' AND NOT ${released('fifo_release')} AND NOT ${outboxClosed})
          OR (state='QUEUED' AND NOT ${ready}) THEN 1 END) AS held,
        COUNT(CASE WHEN state='DEAD' AND NOT ${outboxClosed} THEN 1 END) AS failed,
        ${date("MAX(CASE WHEN state='SENT' THEN delivered_at END)")} AS lastSuccess FROM hd2_courier_outbox`),
      readPool().execute(`SELECT COUNT(*) AS pending,
        COUNT(CASE WHEN TRUE ${fence} THEN 1 END) AS eligible FROM hd2_courier_inbox WHERE state='PENDING'`),
      readPool().execute('SELECT bot_id AS botId,expires_ms AS leaseUntil FROM hd2_courier_workers ORDER BY bot_id')
    ]);
    return { ...out, pending: incoming.pending, incomingHeld: Number(incoming.pending)-Number(incoming.eligible),
      workers: workers.map(w => ({botId:w.botId, online:Number(w.leaseUntil)>Date.now(), lastHeartbeat:new Date(Number(w.leaseUntil)-60000).toISOString()})) };
  }

  async function withActions(direction, rows) {
    const managed = new Set(writerBots(env));
    const candidates = rows.filter(row => managed.has(row.botId) &&
      (direction==='outgoing' ? ['QUEUED','DEAD'].includes(row.state) : !flag(row.closed) && ['PENDING','DEAD'].includes(row.state)));
    const actions = new Map();
    if (direction==='incoming') {
      for (const row of candidates) actions.set(row.id,['clear']);
    } else if (candidates.length) {
      const table=queues.outgoing;
      const cutoff=boundary(env.HDWORK2_COURIER_MANAGEMENT_RETRY_NOT_BEFORE);
      const routing=env.HDWORK2_SHARED_GROUPS_ENABLED==='true'?eligible(table):'';
      const [outbox]=await writePool().execute(`SELECT id,state,lease_until_ms,telegram_message_id,fifo_release,
        last_error_code,last_ack_hash,telegram_error,${closedMarker(table)} AS closed,
        ${cutoff?'created_at>?':'FALSE'} AS afterBoundary,(TRUE ${routing}) AS routeEligible,
        (state='DEAD' ${predicate} AND EXISTS (SELECT 1 FROM hd2_courier_lanes lane
          WHERE lane.bot_id=${table}.bot_id AND lane.conversation_key=${table}.conversation_key)) AS fifoHead
        FROM ${table} WHERE id IN (${candidates.map(()=>'?').join(',')})`,
        [...(cutoff?[cutoff.sql]:[]),...candidates.map(row=>row.id)]);
      const now=Date.now();
      for (const row of outbox) {
        if (!outgoingAvailable(row,now)) continue;
        const allowed=[];
        if (!flag(row.closed) && ['QUEUED','DEAD'].includes(row.state)) allowed.push('clear');
        if (flag(row.fifoHead) && !json(row.fifo_release)) {
          allowed.push('release');
          if (!flag(row.closed) && flag(row.afterBoundary) && flag(row.routeEligible) && confirmedRateLimit(row)) allowed.push('retry');
        }
        actions.set(row.id,allowed);
      }
    }
    return rows.map(row=>({...queueFlags(row),actions:actions.get(row.id)||[]}));
  }

  async function list(direction, input) {
    const table = queue(direction);
    const page = Number(input.page || 1), size = 10;
    if (!Number.isSafeInteger(page) || page < 1 || page > 1000000) throw fail();
    const { where,args } = conditions(direction,input);
    const sort = input.sort === 'oldest' ? 'ASC' : 'DESC';
    const [[rows], [[{total}]], [bots]] = await Promise.all([
      readPool().execute('SELECT '+projected(direction)+joins(direction)+where+` ORDER BY q.created_at ${sort},q.id ${sort} LIMIT ? OFFSET ?`,[...args,size,(page-1)*size]),
      readPool().execute('SELECT COUNT(*) AS total'+joins(direction)+where,args),
      readPool().execute(`SELECT DISTINCT bot_id AS botId FROM ${table} ORDER BY bot_id`)
    ]);
    return { rows:await withActions(direction,rows),total:Number(total),size,bots:bots.map(row=>row.botId) };
  }

  async function detail(direction,id) {
    queue(direction); uuid(id);
    const outgoingText = "CASE WHEN JSON_TYPE(JSON_EXTRACT(q.payload,'$.text'))='STRING' THEN JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.text')) END";
    const original = direction==='outgoing' ? `COALESCE(NULLIF(o.raw_text,''),${outgoingText})` :
      "CASE WHEN JSON_TYPE(JSON_EXTRACT(q.payload,'$.event.text'))='STRING' THEN JSON_UNQUOTE(JSON_EXTRACT(q.payload,'$.event.text')) ELSE o.raw_text END";
    const [[row]] = await readPool().execute('SELECT '+projected(direction)+
      `,${original} AS originalMessage,q.administrative_closure AS closure`+
      (direction==='outgoing'?`,${outgoingText} AS outgoingMessage`:'')+
      joins(direction)+' WHERE q.id=?',[id]);
    if (!row) throw fail(404,'Antrean tidak ditemukan.');
    const [history] = await readPool().execute(`SELECT action,actor_id AS actor,${date('created_at')} AS at
      FROM hd2_audit WHERE action IN ('COURIER_WEB_RETRY','COURIER_WEB_CLEAR','COURIER_WEB_RELEASE','COURIER_ONLINE_FIFO_DISPOSITION','COURIER_ADMIN_CLOSED','COURIER_FIFO_MANUAL_RELEASE','COURIER_FIFO_MANUAL_LATE')
      AND JSON_UNQUOTE(JSON_EXTRACT(detail,'$.outboxId'))=? ORDER BY created_at DESC,id DESC LIMIT 50`,[id]);
    let telegramError = null;
    if (direction==='outgoing' && row.errorCode) {
      try {
        const [[stored]]=await writePool().execute('SELECT telegram_error FROM hd2_courier_outbox WHERE id=?',[id]);
        const report=json(stored?.telegram_error);
        if (report && ({RATE_LIMIT:429,BAD_REQUEST:400,FORBIDDEN:403})[row.errorCode]===report.code)
          telegramError={code:report.code,description:report.description==='[TELEGRAM_DESCRIPTION_REDACTED]'?null:report.description};
      } catch (error) {
        if (error.code!=='OPERATIONAL_POOL_REJECTED') throw error;
      }
    }
    const {closure,...detail}=row;
    const marker=json(closure);
    return { ...queueFlags(detail), history, telegramError, closureOperator:flag(row.closed)?marker.operator:null };
  }

  async function lock(c,direction,id) {
    const table = queue(direction);
    const [[entry]] = await c.execute(`SELECT bot_id FROM ${table} WHERE id=?`,[id]);
    if (!entry) throw fail(404,'Antrean tidak ditemukan.');
    if (!writerBots(env).includes(entry.bot_id))
      throw conflict('Bot belum menggunakan writer fence Courier V2.');
    await enter(c,entry.bot_id);
    const fields=direction==='outgoing'?'id,bot_id,state,attempts,last_error_code,last_ack_hash,telegram_message_id,lease_until_ms,fifo_release,conversation_key,conversation_seq,payload_hash,telegram_error,due_ms,administrative_closure':'id,bot_id,state,attempts,administrative_closure';
    const [[row]] = await c.execute(`SELECT ${fields},${closed} AS closed FROM ${table} q WHERE id=? AND bot_id=? FOR UPDATE NOWAIT`,[id,entry.bot_id]);
    return row;
  }

  async function disposition(c, direction, id, action, actor, expected, preview, clearSuccessors) {
    const row = await lock(c,direction,id);
    if (!row || (flag(row.closed) && action!=='release')) throw conflict('Antrean sudah ditutup atau berubah.');
    const outgoing = direction === 'outgoing';
    if (outgoing ? !['DEAD','QUEUED'].includes(row.state) : !['DEAD','PENDING'].includes(row.state))
      throw conflict('Antrean aktif atau sudah selesai.');
    if (outgoing && !outgoingAvailable(row,Date.now()))
      throw conflict('Antrean masih memiliki lease aktif atau bukti pengiriman.');
    let successors = [];
    if (action === 'release') {
      if (row.state !== 'DEAD' || row.fifo_release || !row.conversation_key) throw conflict('Antrean ini tidak memiliki penghalang FIFO yang bisa dilepas.');
      const [[lane]] = await c.execute('SELECT next_seq FROM hd2_courier_lanes WHERE bot_id=? AND conversation_key=? FOR UPDATE NOWAIT',[row.bot_id,row.conversation_key]);
      if (!lane) throw conflict('Lane FIFO tidak ditemukan.');
      const [[head]] = await c.execute('SELECT id FROM hd2_courier_outbox WHERE id=?'+predicate,[id]);
      if (!head) throw conflict('Asal pesan atau posisi kepala FIFO belum dapat diverifikasi.');
      [successors] = await c.execute(`SELECT id,state,idem_key AS messageKey,attempts,${date('created_at')} AS createdAt
        FROM hd2_courier_outbox WHERE bot_id=? AND conversation_key=? AND conversation_seq>?
        AND state<>'SENT' AND NOT(state='DEAD' AND fifo_release IS NOT NULL)
        ORDER BY conversation_seq LIMIT 101 FOR UPDATE NOWAIT`,[row.bot_id,row.conversation_key,String(row.conversation_seq)]);
      if (successors.length>100) throw conflict('Lane terlalu panjang untuk ditinjau sekaligus.');
      const fingerprint = hash([id,row.payload_hash,row.attempts,row.last_error_code,String(lane.next_seq),successors]);
      const clearable = successors.every(next => next.state==='QUEUED' && Number(next.attempts)===0);
      if (preview) return { fingerprint,successors,clearable };
      if (expected !== fingerprint) throw conflict('Isi lane berubah. Tinjau dampaknya kembali.');
      if (clearSuccessors && !clearable) throw conflict('Ada penerus yang sudah pernah dicoba atau sedang aktif.');
    }
    if (action === 'retry') {
      // Strict SQLite delivery can safely replay only a confirmed RATE_LIMIT retry.
      if (row.state!=='DEAD' || row.fifo_release || !confirmedRateLimit(row) || Number(row.lease_until_ms)>Date.now())
        throw conflict('Retry hanya tersedia untuk penolakan rate limit Telegram yang terkonfirmasi. Hasil tidak pasti tidak diputar ulang.');
      const cutoff = boundary(env.HDWORK2_COURIER_MANAGEMENT_RETRY_NOT_BEFORE);
      if (!cutoff) throw conflict('Batas aktivasi worker belum dikonfigurasi untuk retry.');
      const [[head]] = await c.execute('SELECT id FROM hd2_courier_outbox WHERE id=? AND created_at>?'+predicate+
        (env.HDWORK2_SHARED_GROUPS_ENABLED==='true'?eligible(queues.outgoing):''),[id,cutoff.sql]);
      if (!head) throw conflict('Routing atau FIFO masih menahan pesan ini.');
      await c.execute("UPDATE hd2_courier_outbox SET state='QUEUED',attempts=0,due_ms=?,lease_token=NULL,lease_until_ms=NULL WHERE id=?",
        [Math.max(Date.now(),Number(row.due_ms)),id]);
    } else {
      const at = new Date().toISOString();
      const release = {source:'MANUAL',operator:String(actor),reason:action==='release'?'WEB_RELEASE_FIFO':'ONLINE_CLOSE_WITHOUT_SEND',at,late:false};
      if (action==='release') {
        await c.execute('UPDATE hd2_courier_outbox SET fifo_release=? WHERE id=?',[JSON.stringify(release),id]);
        if (clearSuccessors) for (const next of successors) {
          const closure = {type:'ABANDONED_BY_OPERATOR',operator:String(actor),reason:'WEB_ADMINISTRATIVE_CLOSURE',at,originalState:next.state,fifoReleased:true};
          await c.execute("UPDATE hd2_courier_outbox SET state='DEAD',administrative_closure=?,fifo_release=? WHERE id=?",
            [JSON.stringify(closure),JSON.stringify(release),next.id]);
          await audit(c,actor,'clear',next.id,direction,next);
        }
      }
      else {
        let releaseUnusedLane=false;
        if (outgoing && !row.fifo_release && row.conversation_key && row.conversation_seq!=null) {
          const [[lane]]=await c.execute('SELECT next_seq FROM hd2_courier_lanes WHERE bot_id=? AND conversation_key=? FOR UPDATE NOWAIT',[row.bot_id,row.conversation_key]);
          // Only the last allocated notification can be closed and released in
          // one step. Any existing successor requires an explicit impact review.
          if (lane && BigInt(lane.next_seq)===BigInt(row.conversation_seq)+1n) {
            const [[head]]=await c.execute('SELECT id FROM hd2_courier_outbox WHERE id=?'+predicate,[id]);
            releaseUnusedLane=Boolean(head);
          }
        }
        const closure = {type:'ABANDONED_BY_OPERATOR',operator:String(actor),reason:'WEB_ADMINISTRATIVE_CLOSURE',at,originalState:row.state,fifoReleased:Boolean(row.fifo_release)||releaseUnusedLane};
        if (releaseUnusedLane) await c.execute("UPDATE hd2_courier_outbox SET state='DEAD',administrative_closure=?,fifo_release=? WHERE id=?",[JSON.stringify(closure),JSON.stringify(release),id]);
        else await c.execute(`UPDATE ${queues[direction]} SET state='DEAD',administrative_closure=? WHERE id=?`,[JSON.stringify(closure),id]);
      }
    }
    await audit(c,actor,action,id,direction,row);
    return {id};
  }

  async function act(direction,input,user,{preview=false}={}) {
    queue(direction);
    const {action,ids,fingerprint}=input||{};
    if (!['clear','release','retry'].includes(action) || !Array.isArray(ids) || !ids.length || ids.length>100 ||
      (direction==='incoming' && action!=='clear') || (action==='release' && ids.length!==1) || (preview && action!=='release')) throw fail();
    if (!preview && input.confirm!==true) throw fail(400,'Konfirmasi tindakan diperlukan.');
    const selected = [...new Set(ids.map(uuid))].sort();
    return transactional(async c => {
      const [[actor]]=await c.execute('SELECT role,is_active FROM users WHERE id=? FOR SHARE',[user.id]);
      const [[session]]=await c.execute('SELECT user_id FROM hd2_sessions WHERE token_hash=? AND user_id=? AND revoked=FALSE AND expires_at>UTC_TIMESTAMP(3) FOR SHARE',[digest(user.sessionToken),user.id]);
      if (actor?.role!=='SUPER_ADMIN'||!actor.is_active||!session) throw fail(403);
      const results=[];
      for (const id of selected) results.push(await disposition(c,direction,id,action,user.id,fingerprint,preview,input.clearSuccessors===true));
      return preview?results[0]:{updated:results.length};
    });
  }
  return {status,list,detail,act};
}
module.exports={createManagement};
