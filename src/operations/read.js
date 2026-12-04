const {filters,where,fail,uuid}=require('./policy');
function json(value){if(Buffer.isBuffer(value))value=value.toString('utf8');if(typeof value!=='string')return value||{};try{return JSON.parse(value)||{};}catch{return {};}}
const {attachFeedback}=require('./feedback');
const projection="o.id,o.command,o.access_module AS module,o.status,o.duplicate_of,o.duplicate_decision,o.owner_user_id,o.final_user_id,o.version,o.sc_in,o.inet,o.telegram_timestamp,o.completion_note,DATE_FORMAT(o.started_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS started_at,DATE_FORMAT(o.finished_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS finished_at,owner.name AS owner_name,finisher.name AS final_name";
const joins=' FROM hd2_orders o LEFT JOIN users owner ON owner.id=o.owner_user_id LEFT JOIN users finisher ON finisher.id=o.final_user_id';
const dto=r=>({id:r.id,command:r.command||'manual',module:r.module,status:r.status,duplicateOf:r.duplicate_of,decision:r.duplicate_decision,ownerId:r.owner_user_id,ownerName:r.owner_name,finalName:r.final_name,version:Number(r.version),scIn:r.sc_in,inetMasked:r.inet?(r.inet.length>4?'••••'+r.inet.slice(-4):'••••'):null,receivedAt:new Date(Number(r.telegram_timestamp)*1000).toISOString(),startedAt:r.started_at,finishedAt:r.finished_at,note:r.completion_note});
function processSerial(row){
 const stored=[row.sn_ont_baru,row.sn_ont].find(value=>typeof value==='string'&&value.trim()&&value.trim()!=='-');
 if(stored)return stored.trim();
 if(row.command==='mo'&&typeof row.mo_original==='string'){
  return require('../vlan/format').rawField(row.mo_original,['SN ONT BARU','SN ONT','NO SN ONT']);
 }
 return null;
}
async function readTx(pool,fn){const c=await pool.getConnection();try{await c.query('SET TRANSACTION READ ONLY');await c.beginTransaction();const result=await fn(c);await c.commit();return result;}catch(e){await c.rollback();throw e;}finally{c.release();}}
const aggregateInFlight=new WeakMap();
const capabilities=user=>({escalate:user.username!=='trial_yanto',completionConfirmation:true});
function reader(pool,bimaService){return {
 async list(query,user){
  const f=filters(query,user),w=where(f,user);
  const process=f.tab==='process';
  const oldestFirst=f.tab==='incoming'&&['TIAL','LOGIC'].includes(f.area);
  const includeInet=process||(oldestFirst&&['HD','ADMIN','SUPER_ADMIN'].includes(user.role));
  const stableProcess=process&&['TIAL','LOGIC'].includes(f.area);
  const processFields=stableProcess?`,COALESCE((SELECT MIN(a.created_at) FROM hd2_audit a
    WHERE a.order_id=o.id AND a.to_status='IN_PROGRESS' AND (a.from_status IS NULL OR a.from_status<>'IN_PROGRESS')),o.started_at) AS first_process_at,
    EXISTS(SELECT 1 FROM hd2_audit a WHERE a.order_id=o.id AND a.action='ESCALATE' AND a.created_at>=o.started_at) AS escalated`:'';
  const sort=stableProcess?'first_process_at DESC,o.id DESC':process?'o.started_at DESC,o.id DESC':oldestFirst?'o.telegram_timestamp ASC,o.id ASC':'o.telegram_timestamp DESC,o.id DESC';
  const purposeField="JSON_EXTRACT(o.command_fields,'$.KETERANGAN')";
  const purpose=process?`,CASE WHEN o.command='config_psb' AND JSON_TYPE(${purposeField})='STRING' THEN JSON_UNQUOTE(${purposeField}) END AS psb_purpose`:'';
  const serial=process||oldestFirst?`,CASE WHEN JSON_TYPE(JSON_EXTRACT(o.command_fields,'$."SN ONT BARU"'))='STRING' THEN JSON_UNQUOTE(JSON_EXTRACT(o.command_fields,'$."SN ONT BARU"')) END AS sn_ont_baru,
   CASE WHEN JSON_TYPE(JSON_EXTRACT(o.command_fields,'$."SN ONT"'))='STRING' THEN JSON_UNQUOTE(JSON_EXTRACT(o.command_fields,'$."SN ONT"')) END AS sn_ont,
   CASE WHEN o.command='mo' THEN o.raw_text END AS mo_original`:'';
  const [rows]=await pool.execute(`SELECT ${projection}${purpose}${serial}${processFields}${joins} WHERE ${w.sql} ORDER BY ${sort} LIMIT 26 OFFSET ?`,[...w.values,(f.page-1)*25]);
  const visible=rows.slice(0,25);
  const data=visible.map(row=>({...dto(row),...(stableProcess?{escalated:Number(row.escalated)===1}:{}),...(includeInet?{inet:row.inet||null}:{}),...(process||oldestFirst?{snOnt:processSerial(row)}:{}),...(process&&row.command==='config_psb'&&row.psb_purpose?{purpose:row.psb_purpose}:{})}));
  const bimaScope = process && f.area === 'TIAL' && f.allowed.includes('TIAL');
  const bima = bimaScope && Boolean(bimaService);
  const serverNow=Date.now();
  const bimaStatus = bima ? await require('../bima/store').attachSnapshot(pool, visible, data, serverNow,
    bimaService.workStatus) : bimaScope ? {state:'DISABLED',completedAt:null} : undefined;
  await attachFeedback(pool,data);
  return {data,page:f.page,hasMore:rows.length>25,serverNow:new Date(serverNow).toISOString(),...(bimaStatus?{bimaStatus}:{}),...(stableProcess?{capabilities:{...capabilities(user),...(bima?{bima:true}:{})}}:{})};
 },
 async detail(id,user,page=1){uuid(id);if(!Number.isInteger(page)||page<1||page>10000)throw fail();return readTx(pool,async c=>{
 const f=filters({},user),w=where(f,user,{recap:true});const [[row]]=await c.execute(`SELECT ${projection},o.command_fields,o.raw_text${joins} WHERE o.id=? AND ${w.sql}`,[id,...w.values]);if(!row)throw fail(404);
 const [events]=await c.execute("SELECT a.id,a.action,a.from_status,a.to_status,a.detail,a.user_id,u.name,DATE_FORMAT(a.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') AS at FROM hd2_audit a LEFT JOIN users u ON u.id=a.user_id WHERE a.order_id=? ORDER BY a.created_at DESC,a.id DESC LIMIT 26 OFFSET ?",[id,(page-1)*25]);
 let previous=null;if(row.duplicate_of){const [[prior]]=await c.execute(`SELECT ${projection}${joins} WHERE o.id=? AND ${w.sql}`,[row.duplicate_of,...w.values]);if(prior)previous=dto(prior);}
 const specs={...require('../../contracts/b2c-commands.json'),...require('../../contracts/workspace-commands.json')};const spec=specs[row.command];const original=json(row.command_fields);const fields={};for(const key of spec?[...spec.required,...spec.optional,...(['order','config_psb'].includes(row.command)?['odp','ip_olt','slot','port','valins_id']:[]),...(row.command==='config_psb'?['TIPE ONT BARU']:[])]:[]){const value=original?.[key];fields[key]=key.includes('NIK')?(value?'Disamarkan':null):/^(?:NO INET|NO INTERNET|NO VOICE|NO INET\/TELP)$/.test(key)?(value?'••••'+String(value).slice(-4):null):value??null;}
 const data=dto(row);await attachFeedback(c,[data]);return {data,fields,capabilities:capabilities(user),originalMessage:typeof row.raw_text==='string'?row.raw_text:null,requestText:(row.command==='req'||row.command===null)&&typeof row.raw_text==='string'?row.raw_text.replace(/^\s*\/req(?:@[A-Za-z0-9_]{5,32})?(?=\s|$)/i,''):null,previous,history:events.slice(0,25).map(e=>{const d=json(e.detail);return {id:e.id,action:e.action,from:e.from_status,to:e.to_status,at:e.action==='ORDER_RECEIVED'||e.action==='DUPLICATE_ORDER_RECORDED'?new Date(Number(row.telegram_timestamp)*1000).toISOString():e.at,actor:d?.actorUsername||d?.actorName||e.name||'Sistem / Telegram',actorUsername:d?.actorUsername||null,note:d?.note||d?.reason||null,previousOwnerId:d?.previousOwnerId||null,previousOwnerName:d?.previousOwnerName||null,ownerId:d?.ownerId||null};}),page,hasMore:events.length>25,serverNow:new Date().toISOString()};
 });},
 async recap(query,user){const f=filters(query,user,{recap:true}),w=where(f,user,{recap:true});const who=f.hd;
 let pending=aggregateInFlight.get(pool);if(!pending){pending=new Map();aggregateInFlight.set(pool,pending);}const key=JSON.stringify([w.sql,w.values,who]);if(pending.has(key))return pending.get(key);
 const compute=(async()=>{const [[row]]=await pool.execute(`SELECT COUNT(*) AS total,COALESCE(SUM(CASE WHEN o.status IN ('DONE','FAILED') ${who?'AND o.final_user_id=?':''} AND o.finished_at>=o.started_at THEN TIMESTAMPDIFF(MICROSECOND,o.started_at,o.finished_at)/1000000 ELSE 0 END),0) AS durationSeconds,COUNT(CASE WHEN o.status IN ('DONE','FAILED') ${who?'AND o.final_user_id=?':''} AND o.finished_at>=o.started_at THEN 1 END) AS durationCount,COALESCE(SUM(o.status='WAITING'),0) AS waiting,COALESCE(SUM(o.status='IN_PROGRESS' ${who?'AND o.owner_user_id=?':''}),0) AS process,COALESCE(SUM(o.status='DONE' ${who?'AND o.final_user_id=?':''}),0) AS done,COALESCE(SUM((o.status='FAILED' ${who?'AND o.final_user_id=?':''}) OR (o.status='DUPLICATE' AND o.duplicate_decision='REJECT_DUPLICATE')),0) AS failed FROM hd2_orders o WHERE ${w.sql}`,[...(who?[who,who,who,who,who]:[]),...w.values]);const data=Object.fromEntries(Object.entries(row).map(([k,v])=>[k,Number(v)]));data.averageDurationSeconds=data.durationCount?data.durationSeconds/data.durationCount:0;return {data,serverNow:new Date().toISOString()};})();
 if(pending.size<128){const result=compute.finally(()=>pending.delete(key));pending.set(key,result);return result;}return compute;},
 async people(user,page=1){if(!Number.isInteger(page)||page<1||page>1000)throw fail();const [rows]=await pool.execute(`SELECT DISTINCT u.id,u.name FROM users u JOIN hd2_user_modules m ON m.user_id=u.id WHERE u.role='HD' AND m.module IN (${user.modules.map(()=>'?').join(',')||"''"}) ORDER BY u.id LIMIT 26 OFFSET ?`,[...user.modules,(page-1)*25]);return {data:rows.slice(0,25),hasMore:rows.length>25,page};}
};}
module.exports={reader,dto,projection,joins,readTx};
