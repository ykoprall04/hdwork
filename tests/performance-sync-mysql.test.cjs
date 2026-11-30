const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const mysql = require('mysql2/promise');
const { run, state, countsFor } = require('../src/performance-sync/store');
const { monitoring, change } = require('../src/performance-sync/admin');
const { digest } = require('../src/access/service');

test('MySQL 8.4 Performance Sync snapshot lifecycle, concurrent workers, mapping and role gates', {
  skip: process.env.HD_PERFORMANCE_DISPOSABLE_DOCKER !== 'true', timeout: 120000
}, async () => {
  const container = 'hdwork-performance-sync-' + randomUUID();
  const docker = (...args) => execFileSync('docker', args, { encoding:'utf8' }).trim();
  let db, reader, writer, worker;
  try {
    docker('run','-d','--rm','--name',container,'-e','MYSQL_ALLOW_EMPTY_PASSWORD=yes','-e','MYSQL_DATABASE=hdwork2','-p','127.0.0.1::3306','mysql:8.4');
    for (let retry = 0; ; retry++) {
      try {
        execFileSync('docker',['exec',container,'mysql','--protocol=TCP','-h127.0.0.1','-uroot','-e','SELECT 1','hdwork2'], { stdio:'ignore' });
        break;
      } catch (error) {
        if (retry >= 45) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
    }
    const port = Number(docker('port',container,'3306/tcp').split(':').at(-1));
    db = mysql.createPool({host:'127.0.0.1',port,user:'root',database:'hdwork2',multipleStatements:true,timezone:'Z'});
    await db.query(readFileSync(__dirname + '/../database/manual/023_hdwork2_performance_sync.sql','utf8'));
    await db.query("CREATE TABLE users(id BIGINT PRIMARY KEY,name VARCHAR(100),role VARCHAR(20),is_active BOOLEAN); INSERT INTO users VALUES(1,'HD Test','HD',TRUE); CREATE TABLE hd2_audit(id CHAR(36),action VARCHAR(64),user_id BIGINT,detail JSON); UPDATE hd2_ps_config SET sheet_id='fixture',tab_name='Fixture'");
    await db.query("CREATE TABLE hd2_sessions(token_hash CHAR(64),user_id BIGINT,revoked BOOLEAN,expires_at DATETIME); INSERT INTO users VALUES(2,'Admin','ADMIN',1),(3,'Super','SUPER_ADMIN',1);");
    await db.execute("INSERT INTO hd2_sessions VALUES (?,2,0,'2099-01-01'),(?,3,0,'2099-01-01')",[digest('admin-test'),digest('super-test')]);
    const admin = { id:2, role:'ADMIN' }, superAdmin = { id:3, role:'SUPER_ADMIN' };
    const invalidSource = {link:'https://docs.google.com/spreadsheets/d/fixture12345/edit',tab:'Bad',firstHour:9,auto:false};
    await assert.rejects(change(db,superAdmin,'super-test','source',invalidSource,async()=>async()=>{throw Error('bad header');}), {statusCode:400});
    assert.equal((await state(db)).tab_name,'Fixture');
    await change(db,superAdmin,'super-test','source',{...invalidSource,tab:'New source'},async()=>async()=>({counts:{processed:4}}));
    assert.equal((await state(db)).tab_name,'New source');
    await db.query("CREATE USER 'hdwork_ops_read'@'%' IDENTIFIED BY 'fixture-read', 'hdwork_ops_write'@'%' IDENTIFIED BY 'fixture-write', 'hdwork_performance_sync'@'%' IDENTIFIED BY 'fixture-worker'");
    await db.query(readFileSync(__dirname + '/../database/manual/hdwork2-performance-sync-grants.review.sql','utf8').replaceAll("'localhost'", "'%'"));
    await db.query("GRANT SELECT ON hdwork2.users TO 'hdwork_ops_read'@'%', 'hdwork_ops_write'@'%'; GRANT SELECT ON hdwork2.hd2_sessions TO 'hdwork_ops_write'@'%'; GRANT INSERT ON hdwork2.hd2_audit TO 'hdwork_ops_write'@'%'");
    const fixturePool = (user, password) => mysql.createPool({host:'127.0.0.1',port,user,password,database:'hdwork2',timezone:'Z'});
    reader = fixturePool('hdwork_ops_read', 'fixture-read');
    writer = fixturePool('hdwork_ops_write', 'fixture-write');
    worker = fixturePool('hdwork_performance_sync', 'fixture-worker');
    const row=['WO1','MODIFY','A','S','COMPWORK','PIC A','2026-11-30'];
    const queue=()=>db.execute("INSERT INTO hd2_ps_run(id,state,actor) VALUES (?,'QUEUED',1)",[randomUUID()]);
    const make=(size,hash)=>async()=>async()=>({rows:Array.from({length:size},()=>row),checksum:hash.repeat(64),counts:{processed:size}});
    await queue(); await run(worker,make(4,'a'));
    const first=(await state(db)).active_id;
    assert.ok(first);
    const [[details]]=await db.query('SELECT COUNT(*) n FROM hd2_ps_detail');
    assert.equal(details.n,4);
    const [aliases]=await db.query('SELECT pic_hash FROM hd2_ps_pic');
    await change(writer,admin,'admin-test','mapping',{ id:aliases[0].pic_hash, userId:1 });
    await change(writer,admin,'admin-test','weights',{ MODIFY:{completed:2.5,cancelled:0.25}, DISCONNECT:{completed:1,cancelled:0} });
    const [[stored]]=await db.query("SELECT completed FROM hd2_ps_weight WHERE order_type='MODIFY'");
    assert.equal(stored.completed,'2.50');
    assert.equal(Number((await countsFor(reader,'2026-11-30','2026-12-01')).rows[0].count),4);
    await queue(); await run(worker,make(4,'a'));
    assert.equal((await state(db)).active_id,first);
    await queue(); await run(worker,make(2,'b'));
    const candidate=(await state(db)).pending_id;
    const status=await monitoring(reader,{role:'ADMIN'});
    assert.equal(status.pending.id,candidate);
    assert.equal(Number(status.pending.old_count),4);
    assert.equal(Number(status.pending.new_count),2);
    assert.equal((await state(db)).active_id,first);
    await assert.rejects(change(writer,admin,'admin-test','decision',{id:candidate,approve:true}), {statusCode:403});
    await change(writer,superAdmin,'super-test','decision',{id:candidate,approve:false});
    assert.equal((await state(db)).active_id,first);
    await queue(); await run(worker,make(2,'b'));
    const next=(await state(db)).pending_id;
    await change(writer,superAdmin,'super-test','decision',{id:next,approve:true});
    assert.equal((await state(db)).active_id,next);
    await queue(); await assert.rejects(run(worker,async()=>{throw Error('fixture failure')}));
    assert.equal((await state(db)).active_id,next);
    await queue();
    let release,started;
    const waiting=new Promise(resolve=>{release=resolve});
    const ready=new Promise(resolve=>{started=resolve});
    const running=run(worker,async()=>async()=>{started();await waiting;return {rows:[row,row],checksum:'b'.repeat(64),counts:{processed:2}}});
    await ready;
    await run(worker,async()=>assert.fail('second worker must not read'));
    release(); await running;
    await queue();
    await db.query("CREATE TRIGGER fail_candidate BEFORE INSERT ON hd2_ps_count FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture failure'");
    await assert.rejects(run(worker,make(5,'d')));
    await db.query('DROP TRIGGER fail_candidate');
    assert.equal((await state(db)).active_id,next);
    await queue(); await run(worker,make(0,'c'));
    assert.ok((await state(db)).pending_id);
    assert.equal((await state(db)).active_id,next);
  } finally {
    await Promise.all([db, reader, writer, worker].filter(Boolean).map(pool => pool.end()));
    try { docker('rm','-f',container); } catch {}
  }
});
