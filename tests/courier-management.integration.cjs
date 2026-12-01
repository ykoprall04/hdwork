// Run against an empty, disposable MySQL 8.4 instance on loopback port 43306.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync, mkdirSync } = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
const express = require('express');
const { chromium } = require('../frontend/node_modules/playwright');
const { policies, reviewOperationalGrants } = require('../src/config/operational-grants');
const { MysqlStore } = require('../src/courier/mysql-store');
const { KEY } = require('../src/courier/writer-fence');

const root = path.resolve(__dirname,'..');
const origin = 'http://localhost:5193';
const screenshots = process.env.HDWORK_SCREENSHOTS;
const db = {host:'127.0.0.1',port:43306,timezone:'Z'};
const fixturePassword = 'isolated-fixture-password';
const bot = 'fixture';
const destination = { method:'sendMessage',chat_id:'-1001',reply_to_message_id:'10',telegram_thread_id:null,thread_mode:'non_topic',text:'Pesan uji Courier' };
const migrations = ['004_hdwork2_courier.sql','005_hdwork2_b2c_audit.sql','006_hdwork2_commands.sql',
  '007_hdwork2_auth.sql','008_hdwork2_operations.sql','009_hdwork2_courier_runtime.sql','010_hdwork2_account_approval.sql',
  '012_hdwork2_system_monitoring.sql','013_hdwork2_live_chat.sql','014_hdwork2_shared_groups.review.sql',
  '015_hdwork2_fifo_ack.review.sql','016_fifo_release.PLAN_ONLY.sql','017_administrative_closure.PLAN_ONLY.sql'];

async function main() {
  assert.equal(process.argv[2], '--disposable');
  const setup = await mysql.createConnection({...db,user:'root'});
  const pools = [];
  let server, browser;
  try {
    await setup.query('CREATE DATABASE hdwork2');
    async function migration(file) {
      const sql = readFileSync(path.join(root,'database/manual',file),'utf8').replace(/^--.*$/gm,'');
      for (const statement of sql.split(';').map(s=>s.trim()).filter(Boolean)) await setup.query(statement);
    }
    for (const file of migrations) await migration(file);
    for (const [account, profile] of [['hdwork_ops_read','chatRead'],['hdwork_ops_write','chatWriteFifo']]) {
      await setup.query(`CREATE USER '${account}'@'localhost' IDENTIFIED BY ?`,[fixturePassword]);
      for (const [table, grants] of Object.entries(policies[profile]))
        await setup.query(`GRANT ${grants.join(',')} ON hdwork2.${table} TO '${account}'@'localhost'`);
    }
    await migration('024_hdwork2_courier_management.review.sql');
    await migration('hdwork2-courier-management-grants.review.sql');
    const [[client]]=await setup.query("SELECT SUBSTRING_INDEX(USER(),'@',-1) AS host");
    assert.match(client.host,/^[a-z0-9.-]+$/i);
    for (const [account, profile] of [['hdwork_ops_read','courierManagementRead'],['hdwork_ops_write','courierManagementWrite']]) {
      const [grants] = await setup.query(`SHOW GRANTS FOR '${account}'@'localhost'`);
      assert.deepEqual(reviewOperationalGrants(grants,profile),{ok:true,role:profile,unsafe:false,missing:[]});
      if(client.host!=='localhost'){
        await setup.query(`CREATE USER '${account}'@'${client.host}' IDENTIFIED BY ?`,[fixturePassword]);
        for(const row of grants) {
          const grant=Object.values(row)[0];
          if(!grant.startsWith('GRANT USAGE'))await setup.query(grant.replace(/@`localhost`$/,`@'${client.host}'`));
        }
      }
      pools.push(mysql.createPool({...db,user:account,password:fixturePassword,database:'hdwork2',supportBigNumbers:true,bigNumberStrings:true}));
    }
    const workerPool = mysql.createPool({...db,user:'root',database:'hdwork2'});
    pools.push(workerPool);
    Object.assign(process.env,{
      DB_NAME:'hdwork2',FRONTEND_ORIGINS:origin,JWT_SECRET:randomUUID()+randomUUID(),
      HDWORK2_AUTH_V2:'true',HDWORK2_OPERATIONS_ENABLED:'true',HDWORK2_COURIER_MANAGEMENT_ENABLED:'true',
      HDWORK2_SHARED_GROUPS_ENABLED:'true',HDWORK2_COURIER_WRITER_V2_BOTS_JSON:'["fixture"]',
      HDWORK2_COURIER_MANAGEMENT_RETRY_NOT_BEFORE:'2020-01-01T00:00:00.000Z'
    });
    for(const pool of pools.slice(0,2)){
      const execute=pool.execute.bind(pool);
      pool.execute=async(...args)=>{try{return await execute(...args);}catch(e){console.error(e.code,e.message);throw e;}};
    }
    const grantPools=require('../src/config/operational-pools');
    grantPools.getReadPool=()=>pools[0];
    grantPools.getWritePool=()=>pools[1];
    require.cache[require.resolve('../src/config/database')] = {exports:workerPool};
    const app=express();
    app.use(express.json());
    app.use('/api/auth',require('../src/access/routes'));
    app.use('/api/operations',require('../src/operations/routes'));
    app.use(express.static(path.join(root,'frontend/dist')));
    app.get(['/admin/courier','/login','/check-in','/jobs'],(_req,res)=>res.sendFile(path.join(root,'frontend/dist/index.html')));
    server=await new Promise((resolve,reject)=>{
      const listener=app.listen(5193,'127.0.0.1',()=>resolve(listener));
      listener.once('error',reject);
    });

    const passwordHash=await bcrypt.hash(fixturePassword,4);
    await setup.execute("INSERT INTO users(name,username,password_hash,role) VALUES ('Super Admin Uji','fixtureadmin',?,'SUPER_ADMIN'),('Operator HD','fixturehd',?,'HD')",[passwordHash,passwordHash]);
    await setup.execute("INSERT INTO hd2_courier_workers(bot_id,worker_id,lease_token,expires_ms) VALUES (?,?,?,?)",[bot,randomUUID(),randomUUID(),Date.now()+60000]);
    await setup.execute("INSERT INTO hd2_courier_lanes(bot_id,conversation_key,next_seq) VALUES (?,?,3)",[bot,KEY]);
    await setup.execute("INSERT INTO hd2_system_mappings(id,bot_id,category,profile,chat_id,route_key,enabled,verified) VALUES (?,'fixture','TIAL','ALL','-1001','-1001',TRUE,TRUE)",[randomUUID()]);
    const order=randomUUID();
    await setup.execute("INSERT INTO hd2_orders(id,bot_id,module,business_day,chat_id,message_id,status,telegram_timestamp,sc_in,owner_user_id,raw_text) VALUES (?,'fixture','TIAL','2026-11-30','-1001','10','IN_PROGRESS',UNIX_TIMESTAMP(),'SC-082727',2,'Pesan Telegram asli uji')",[order]);
    const worker = new MysqlStore({pool:workerPool,botId:bot,maxAttempts:1,activationBoundary:process.env.HDWORK2_COURIER_MANAGEMENT_RETRY_NOT_BEFORE,recordDeliveryTime:true});
    const retry = await worker.enqueue('fixture:pick',destination);
    const [first]=await worker.claim();
    assert.equal(first.delivery_id,retry);
    await worker.settle(retry,{lease_token:first.lease_token,result:'retry',error_code:'RATE_LIMIT',telegram_error:{source:'TELEGRAM_BOT_API',code:429,description:'fixture',rejected:true}});
    // Set the synthetic backoff in the past so the test does not sleep.
    await setup.execute('UPDATE hd2_courier_outbox SET due_ms=0,lease_until_ms=0,administrative_closure=CAST(? AS JSON) WHERE id=?',['null',retry]);
    const next=await worker.enqueue('fixture:done',destination);
    const blockedIncoming=[randomUUID(),randomUUID()];
    for (const [index,id] of blockedIncoming.entries())
      await setup.execute("INSERT INTO hd2_courier_inbox(id,bot_id,update_id,payload_hash,payload,due_ms) VALUES (?,'fixture',?,REPEAT('a',64),?,0)",
        [id,String(index+1),JSON.stringify({event:{kind:'message',chat_id:'-1002',message_id:'20',timestamp:1,text:'Pesan incoming uji'}})]);

    browser=await chromium.launch({executablePath:process.env.HD_CHROMIUM_PATH||'/usr/bin/chromium',headless:true});
    const context=await browser.newContext({viewport:{width:1536,height:1024}});
    const screenshot=async name=>{
      if (!screenshots) return;
      await page.waitForFunction(() => document.getAnimations().every(animation =>
        animation.effect?.getTiming().iterations===Infinity ||
        (!animation.pending && animation.playState!=='running')
      ));
      mkdirSync(screenshots,{recursive:true});
      await page.screenshot({path:path.join(screenshots,name+'.png'),fullPage:true});
    };
    async function login(session,username) {
      const response=await session.request.post(origin+'/api/auth/login',{headers:{Origin:origin},data:{username,password:fixturePassword}});
      assert.equal(response.status(),200);
      return (await response.json()).data.csrf;
    }
    const csrf=await login(context,'fixtureadmin');
    const health=await context.request.get(origin+'/api/operations/courier/status');
    assert.equal(health.status(),200,await health.text());
    const hd=await browser.newContext();
    await login(hd,'fixturehd');
    assert.equal((await hd.request.get(origin+'/api/operations/courier/status')).status(),403);
    const action=(direction,body,endpoint='actions',token=csrf)=>context.request.post(origin+'/api/operations/courier/'+direction+'/'+endpoint,{headers:{Origin:origin,'X-CSRF-Token':token},data:body});
    assert.equal((await action('outgoing',{action:'retry',ids:[retry],confirm:true},'actions','a'.repeat(64))).status(),403);
    await context.addInitScript(()=>sessionStorage.setItem('hdwork:operational:checkin:1','ONLINE'));
    const page=await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>console.error('Browser error',e.message));
    page.on('response',r=>{if(r.url().includes('/api/')&&r.status()>=400)console.error(r.status(),r.url());});
    await page.goto(origin+'/admin/courier');
    await page.getByRole('heading',{name:'Pengelolaan Courier'}).waitFor({timeout:10000}).catch(async error=>{console.error(page.url(),await page.locator('body').innerText());throw error;});
    await page.getByText('Terhubung',{exact:false}).first().waitFor();
    await screenshot('monitoring-light');
    await page.getByRole('button',{name:'Outgoing',exact:true}).click();
    await page.getByRole('button',{name:'SC-082727',exact:true}).first().waitFor();
    const initialQueue=await context.request.get(origin+'/api/operations/courier/outgoing/queue');
    const initialRows=(await initialQueue.json()).rows;
    assert.equal(initialRows.find(row=>row.id===retry).closed,0);
    assert.equal(initialRows.find(row=>row.id===retry).released,0);
    assert.deepEqual(initialRows.find(row=>row.id===retry).actions,['clear','release','retry']);
    assert.deepEqual(initialRows.find(row=>row.id===next).actions,['clear']);
    assert.equal(Number((await health.json()).held),2);
    await page.getByRole('checkbox',{name:'Pilih semua di halaman'}).check();
    assert.equal(await page.getByRole('button',{name:'Retry Terpilih'}).isEnabled(),false);
    assert.equal(await page.getByRole('button',{name:'Release FIFO',exact:true}).isEnabled(),false);
    assert.equal(await page.getByRole('button',{name:'Bersihkan Terpilih'}).isEnabled(),true);
    await page.getByRole('checkbox',{name:'Pilih semua di halaman'}).uncheck();
    await screenshot('outgoing-light');
    await page.getByRole('button',{name:'Detail',exact:true}).first().click();
    const detail=page.getByRole('dialog',{name:'Detail antrean'});
    await detail.getByText('Operator HD',{exact:true}).waitFor();
    const detailSurface=await detail.evaluate(popup => {
      const style=getComputedStyle(popup);
      const canvas=new OffscreenCanvas(1,1).getContext('2d');
      canvas.fillStyle=style.backgroundColor;
      canvas.fillRect(0,0,1,1);
      return {opacity:style.opacity,backgroundAlpha:canvas.getImageData(0,0,1,1).data[3]};
    });
    assert.deepEqual(detailSurface,{opacity:'1',backgroundAlpha:255});
    await detail.getByText('Pesan Telegram asli uji',{exact:true}).waitFor();
    await detail.getByText('Gagal (DEAD)',{exact:true}).waitFor();
    await detail.getByText(/Telegram 429/).waitFor();
    await screenshot('detail-light');
    await detail.getByRole('button',{name:'Tutup detail'}).click();
    await page.getByRole('button',{name:'Retry',exact:true}).click();
    await page.getByRole('button',{name:'Konfirmasi (1)',exact:true}).click();
    await page.getByText('1 pesan dikembalikan ke antrean Courier.').waitFor();
    const [claimed]=await worker.claim();
    assert.equal(claimed.delivery_id,retry);
    assert.equal((await action('outgoing',{action:'clear',ids:[retry],confirm:true})).status(),409);
    await worker.settle(retry,{lease_token:claimed.lease_token,result:'retry',error_code:'NETWORK'});
    const uncertain=await action('outgoing',{action:'retry',ids:[retry],confirm:true});
    assert.equal(uncertain.status(),409);
    await setup.execute('UPDATE hd2_courier_outbox SET lease_until_ms=0 WHERE id=?',[retry]);
    const review=await action('outgoing',{action:'release',ids:[retry]},'impact');
    assert.equal(review.status(),200,await review.text());
    const impact=await review.json();
    assert.equal(impact.successors[0].id,next);
    assert.equal((await action('outgoing',{action:'release',ids:[retry],confirm:true,fingerprint:'stale'})).status(),409);
    const uncertainQueue=await context.request.get(origin+'/api/operations/courier/outgoing/queue');
    assert.deepEqual((await uncertainQueue.json()).rows.find(row=>row.id===retry).actions,['clear','release']);
    const release=await action('outgoing',{action:'release',ids:[retry],confirm:true,fingerprint:impact.fingerprint,clearSuccessors:true});
    assert.equal(release.status(),200,await release.text());
    assert.deepEqual(await worker.claim(),[]);
    const [[closed]]=await setup.execute("SELECT state,fifo_release,administrative_closure FROM hd2_courier_outbox WHERE id=?",[next]);
    assert.equal(closed.state,'DEAD');
    assert.ok(closed.fifo_release && closed.administrative_closure);
    const final=await worker.enqueue('fixture:done-released',destination);
    const [delivered]=await worker.claim();
    assert.equal(delivered.delivery_id,final);
    await worker.settle(final,{lease_token:delivered.lease_token,result:'sent',telegram_message_id:'777'});
    assert.equal((await action('outgoing',{action:'clear',ids:[retry],confirm:true})).status(),200);

    await page.getByRole('button',{name:'Incoming',exact:true}).click();
    await page.getByRole('button',{name:'Detail',exact:true}).first().waitFor();
    await page.getByRole('button',{name:'Detail',exact:true}).first().click();
    await detail.getByText('Pesan incoming uji',{exact:true}).waitFor();
    assert.equal(await detail.getByText('FIFO',{exact:true}).count(),0);
    await detail.getByRole('button',{name:'Tutup detail'}).click();
    await detail.waitFor({state:'hidden'});
    await screenshot('incoming-light');
    await page.getByRole('checkbox',{name:'Pilih semua di halaman'}).check();
    await page.getByRole('button',{name:'Bersihkan Terpilih'}).click();
    await page.getByRole('button',{name:'Konfirmasi (2)',exact:true}).click();
    await page.getByText('2 antrean ditutup secara administratif.').waitFor();
    const [[incoming]]=await setup.query("SELECT COUNT(*) AS n FROM hd2_courier_inbox WHERE state='DEAD' AND administrative_closure IS NOT NULL");
    assert.equal(incoming.n,2);
    const [[unchanged]]=await setup.execute('SELECT version,status FROM hd2_orders WHERE id=?',[order]);
    assert.deepEqual(unchanged,{version:0,status:'IN_PROGRESS'});
    const [[audit]]=await setup.query("SELECT COUNT(*) AS n FROM hd2_audit WHERE action LIKE 'COURIER_WEB_%'");
    assert.equal(audit.n,6);

    await page.getByRole('button',{name:'Riwayat',exact:true}).click();
    await page.getByRole('heading',{name:'Riwayat Courier',exact:true}).waitFor();
    await page.getByRole('button',{name:'Detail',exact:true}).first().waitFor();
    const courierTabs=page.getByRole('navigation',{name:'Pengelolaan Courier'});
    assert.deepEqual(await courierTabs.locator('[aria-current="page"]').allTextContents(),['Riwayat']);
    await courierTabs.getByRole('button',{name:'Incoming',exact:true}).hover();
    const tabBackgrounds=await courierTabs.locator('button').evaluateAll(buttons =>
      buttons.map(button => getComputedStyle(button).backgroundColor)
    );
    assert.equal(tabBackgrounds[2],tabBackgrounds[0]);
    assert.notEqual(tabBackgrounds[2],tabBackgrounds[3]);
    await page.getByRole('heading',{name:'Riwayat Courier',exact:true}).hover();
    assert.equal(await page.getByRole('button',{name:'Bersihkan antrean'}).count(),0);
    await screenshot('riwayat-light');
    await page.getByLabel('Status',{exact:true}).selectOption('CLOSED');
    await page.getByRole('table').getByText('Ditutup administratif',{exact:true}).first().waitFor();
    await page.getByLabel('Bot',{exact:true}).selectOption('fixture');
    await page.getByRole('textbox',{name:'Cari order atau pesan'}).fill('SC-082727');
    await page.getByRole('button',{name:'SC-082727',exact:true}).first().waitFor();
    await page.getByLabel('Umur Antrean',{exact:true}).selectOption('30');
    await page.getByText('Tidak ada antrean untuk filter ini.').waitFor();
    await page.getByRole('button',{name:/mode malam/i}).click();
    await page.getByRole('button',{name:'Monitoring',exact:true}).click();
    await screenshot('monitoring-dark');
    await page.getByRole('button',{name:'Outgoing',exact:true}).click();
    await page.getByText('Tidak ada antrean untuk filter ini.').waitFor();
    await screenshot('outgoing-dark');
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('button',{name:'Monitoring',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await screenshot('monitoring-mobile');
    const legacy=randomUUID();
    await setup.execute("INSERT INTO hd2_courier_outbox(id,bot_id,idem_key,payload_hash,payload,state,due_ms,administrative_closure) VALUES (?,'fixture','fixture:legacy',REPEAT('b',64),?,'DEAD',0,?)",
      [legacy,JSON.stringify({...destination,reply_to_message_id:'999'}),JSON.stringify({type:'ABANDONED_BY_OPERATOR',operator:'fixture'})]);
    const legacyHistory=await context.request.get(origin+'/api/operations/courier/outgoing/queue?history=true&status=CLOSED');
    const legacyRow=(await legacyHistory.json()).rows.find(row=>row.id===legacy);
    assert.equal(legacyRow.closed,1);
    assert.equal(legacyRow.released,0);
    assert.deepEqual(legacyRow.actions,[]);
    const legacyDetail=await context.request.get(origin+'/api/operations/courier/outgoing/queue/'+legacy);
    const legacyMessage=await legacyDetail.json();
    assert.equal(legacyMessage.originalMessage,destination.text);
    assert.equal(legacyMessage.outgoingMessage,destination.text);
    console.log('PASS: MySQL grants, authenticated UI and API, role and CSRF checks, filters, retry through the worker, uncertain replay rejection, active lease guard, release review, successor clear, bulk incoming close, audit, and order preservation.');
  } finally {
    await browser?.close();
    if(server)await new Promise(resolve=>server.close(resolve));
    await Promise.all(pools.map(pool=>pool.end()));
    await setup.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
