'use strict';

const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function run() {
  const browser = await chromium.launch({headless:true,executablePath:process.env.HD_CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
  const base=process.env.HD_PREVIEW_URL||'http://127.0.0.1:5192';
  const output=process.env.HD_BIMA_CAPTURE_DIR;
  if(output)await fs.mkdir(output,{recursive:true});
  const issues=[];
  const date = '2026-12-03T05:20:00Z';
  const workorders = [
    {number:'WO069466072',status:'COMPWORK',change:{from:'STARTWORK',at:Date.parse(date)}},
    {number:'WO069466073',status:'VALSTART'},
    {number:'WO069466074',status:'WORKFAIL'},
    {number:'WO069466075',status:'INSCOMP'},
    {number:'WO069466076',status:'STATUS BARU'}
  ];
  const row = (n, state, ownerId=2, command='order') => ({
    id:`90000000-1000-4000-8000-${String(n).padStart(12,'0')}`, command,
    module:command==='req'?'REQ':'TIAL', status:'IN_PROGRESS',
    ownerId,ownerName:ownerId===2?'HD Uji':'Petugas Lain',version:1,scIn:state==='unsupported'?'DGPS0003-AOi42':'DGPS000'+n,
    receivedAt:date,startedAt:date,decision:null,duplicateOf:null,finalName:null,note:null,escalated:n===1,
    bima:state ? {state,stale:n===5,workorders:state==='found'?workorders:[]} : undefined
  });
  const rows = [row(1,'found'),row(2,'empty'),row(3,'unsupported'),row(4,'unavailable'),row(5,'found',3),row(6,null,2,'req')];
  const incomingId='DGPS'+'1'.repeat(21)+'-AOi0'+'1'.repeat(21);
  const waitingTial={...row(8,null),status:'WAITING',scIn:incomingId,ownerId:null,ownerName:null,snOnt:'ZTEG-FIXTURE',inet:'123456783222',inetMasked:'••••3222'};
  const waitingLogic={...waitingTial,id:'90000000-1000-4000-8000-000000000009',command:'config_psb',module:'LOGIC_PSB',snOnt:'HWTC-FIXTURE',inet:undefined};
  let bimaStatus={state:'CONNECTED',completedAt:Date.parse(date)-120_000};
  let role='HD', enabled=true, settings={enabled:true,start:'07:30',stop:'22:00',interval:10};
  const actions=[];
  try {
    const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']});
    await context.addInitScript(()=>{
      sessionStorage.setItem('hdwork:operational:checkin:2','ONLINE');
      window.streams=[];
      window.EventSource=class extends EventTarget{constructor(){super();window.streams.push(this);}close(){this.closed=true;}};
    });
    await context.route('**/*',async route=>{
      const req=route.request(), url=new URL(req.url());
      if(url.origin!==new URL(base).origin) return route.abort();
      if(!url.pathname.startsWith('/api/')) return route.continue();
      const reply=(json,status=200)=>route.fulfill({status,json});
      switch(url.pathname){
      case '/api/auth/me':
        return reply({success:true,csrf:'a'.repeat(64),data:{id:2,name:'HD Uji',username:'fixture',role,modules:['TIAL','REQ','LOGIC_PSB'],bimaIntegration:role==='SUPER_ADMIN'&&enabled}});
      case '/api/operations/orders': {
        const process=url.searchParams.get('tab')==='process';
        const all=url.searchParams.get('mine')==='false';
        const command=url.searchParams.get('command');
        const tial=url.searchParams.get('area')==='TIAL';
        return reply({data:process?rows.filter(row=>(all||row.ownerId===2)&&(!command||row.command===command)):[tial?waitingTial:waitingLogic],
          page:1,hasMore:false,serverNow:date,...(process&&tial?{bimaStatus}:{}),
          capabilities:{escalate:true,completionConfirmation:true,bima:process && enabled && url.searchParams.get('area')==='TIAL'}});
      }
      case '/api/operations/order-notes':
      case '/api/operations/chat/incoming-summary':
        return reply({data:[]});
      case '/api/operations/recap':
        return reply({data:{waiting:0,process:5,done:0,failed:0,total:5}});
      case '/api/operations/bima':
        assert.equal(role,'SUPER_ADMIN');
        return reply({settings,state:'CONNECTED',runner:'READY',scopeOrders:5,uniqueKeys:4,
          metrics:{found:1,missing:2,totalWO:3,requests:1,pages:1,durationMs:1641},completedAt:Date.parse(date),nextAt:Date.parse(date)+600000,canControl:true,canSync:true});
      case '/api/operations/bima/settings':
      case '/api/operations/bima/login':
      case '/api/operations/bima/sync':
        assert.equal(req.headers()['x-csrf-token'],'a'.repeat(64));
        if(url.pathname.endsWith('/settings')) settings=req.postDataJSON();
        actions.push(url.pathname.split('/').pop());
        return reply({success:true});
      default:
        issues.push(url.pathname);
        return reply({},404);
      }
    });
    const page=await context.newPage();
    page.on('pageerror',error=>issues.push(error.message));
    page.setDefaultTimeout(10_000);
    await page.clock.install({time:new Date(date)});
    const incomingLink=page.getByRole('link',{name:incomingId,exact:true});
    for(const [area,sn] of [['LOGIC','HWTC-FIXTURE'],['TIAL','ZTEG-FIXTURE']]){
      await page.goto(base+'/work/B2C/'+area);
      await incomingLink.waitFor();
      assert.equal(await incomingLink.getAttribute('title'),incomingId);
      assert.ok(await incomingLink.evaluate(node=>node.scrollWidth>node.clientWidth&&getComputedStyle(node).whiteSpace==='nowrap'));
      const cell=incomingLink.locator('xpath=ancestor::td');
      assert.equal(await cell.getByText(/SC\/IN:/).count(),0);
      const inet=await cell.getByText(area==='TIAL'?'123456783222':'••••3222',{exact:true}).boundingBox();
      const serial=await cell.getByText(sn,{exact:true}).boundingBox();
      assert.equal(serial.y,inet.y);
      if(output)await page.screenshot({path:path.join(output,`bima-incoming-${area.toLowerCase()}.png`),animations:'disabled'});
      await cell.getByRole('button',{name:'Salin identifier order'}).click();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),incomingId);
    }
    waitingTial.scIn=null;
    await page.reload();
    const fullInetLink=page.getByRole('link',{name:'123456783222',exact:true});
    await fullInetLink.waitFor();
    await fullInetLink.locator('xpath=ancestor::td').getByRole('button',{name:'Salin identifier order'}).click();
    await page.waitForFunction(async()=>await navigator.clipboard.readText()==='123456783222');
    const processTab=()=>page.getByRole('navigation',{name:'Status pekerjaan'}).getByRole('button',{name:'PROSES CEK',exact:true});
    await processTab().click();
    const column=page.getByRole('columnheader',{name:'BIMA',exact:true});
    await column.waitFor();
    const headers=await page.getByRole('columnheader').allTextContents();
    assert.deepEqual(headers.slice(1,5),['Keterangan','BIMA','Kategori','Durasi']);
    assert.ok(headers.includes('Catatan') && headers.includes('Aksi'));
    await page.getByText('Format belum didukung',{exact:true}).waitFor();
    await page.getByText('Belum tersedia',{exact:true}).waitFor();
    await page.getByLabel('Tidak ditemukan',{exact:true}).waitFor();
    await page.getByText('BIMA terhubung · Sinkronisasi 2 menit lalu',{exact:true}).waitFor();
    const number=page.getByText('WO069466072',{exact:true});
    await number.dblclick();
    await page.keyboard.press('Control+c');
    await page.waitForFunction(async()=>await navigator.clipboard.readText()==='WO069466072');
    assert.equal(await page.getByRole('button',{name:/Salin WO/}).count(),0);
    const change=page.getByText('↻',{exact:true}).first();
    assert.match(await change.getAttribute('title'),/Sebelumnya STARTWORK.*WIB/);
    await page.locator('.op-advanced-filters summary').click();
    await page.getByLabel('Cakupan proses').selectOption('false');
    await page.getByText('Data lama',{exact:true}).waitFor();
    await page.getByLabel('Jenis perintah').selectOption('req');
    await column.waitFor({state:'hidden'});
    await page.getByLabel('Jenis perintah').selectOption('');
    await column.waitFor();
    await page.locator('.op-advanced-filters summary').click();
    const complete=page.getByText('COMPWORK',{exact:true}).first();
    const inProcess=page.getByText('VALSTART',{exact:true}).first();
    const failed=page.getByText('WORKFAIL',{exact:true}).first();
    const incomplete=page.getByText('INSCOMP',{exact:true}).first();
    const neutral=page.getByText('STATUS BARU',{exact:true}).first();
    const colors={};
    for(const [device,width] of [['desktop',1920],['mobile',390]]) {
      await page.setViewportSize({width,height:width===1920?1080:950});
      for(const theme of ['light','dark']){
        await page.evaluate(theme=>document.documentElement.classList.toggle('dark',theme==='dark'),theme);
        await complete.waitFor();
        const values=await Promise.all([complete,inProcess,failed,neutral].map(locator=>locator.evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor])));
        assert.equal(new Set(values.map(x=>x[0])).size,4);
        assert.equal(new Set(values.map(x=>x[1])).size,1);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        assert.equal(await incomplete.evaluate(node=>getComputedStyle(node).color),values[2][0]);
        assert.ok(await page.locator('.op-bima-workorder').evaluateAll(rows=>rows.every(row=>{
          const [number,status]=row.children;
          const a=number.getBoundingClientRect(),b=status.getBoundingClientRect();
          return b.left>=a.right && Math.abs(a.top-b.top)<1 && [number,status.firstElementChild].every(text=>text.scrollWidth<=text.clientWidth && getComputedStyle(text).textOverflow!=='ellipsis');
        })));
        if(device==='desktop')colors[theme]=values[0][0];
        if(output)await page.screenshot({path:path.join(output,`bima-${device}-${theme}.png`),fullPage:true,animations:'disabled'});
      }
    }
    assert.notEqual(colors.light,colors.dark);
    const oldRowHeight=(await complete.locator('xpath=../..').boundingBox()).height;
    await page.clock.fastForward(600_000);
    await change.waitFor({state:'hidden'});
    assert.equal((await complete.locator('xpath=../..').boundingBox()).height,oldRowHeight);
    for (const [state, label] of [
      ['SYNCING','BIMA sedang sinkronisasi…'],['LOGIN_REQUIRED','BIMA perlu login ulang'],
      ['FAILED','BIMA mengalami gangguan · Perlu pengecekan Admin'],['ACCESS_DENIED','BIMA akses ditolak · Perlu pengecekan Admin'],
      ['OUTSIDE_HOURS','BIMA di luar jam operasional'],['NO_VALID_IDENTIFIERS','BIMA · Tidak ada identifier valid'],
      ['NOT_SYNCED','BIMA belum melakukan sinkronisasi'],['DISABLED','BIMA nonaktif']
    ]) {
      bimaStatus={state,completedAt:null};
      await page.evaluate(()=>{
        for(const stream of window.streams)if(!stream.closed)stream.dispatchEvent(new MessageEvent('change',{data:JSON.stringify({changed:true,modules:['TIAL']})}));
      });
      await page.clock.fastForward(2_500);
      await page.getByText(label,{exact:true}).waitFor();
    }
    enabled=false;
    await page.reload(); await processTab().click();
    await page.getByRole('columnheader',{name:'Kategori'}).waitFor();
    assert.equal(await column.count(),0);
    await page.goto(base+'/admin/bima');
    await page.getByText('Integrasi BIMA tidak tersedia untuk akun ini.').waitFor();
    role='SUPER_ADMIN'; enabled=true;
    await page.setViewportSize({width:1440,height:950});
    await page.reload();
    await page.getByRole('heading',{name:'Integrasi BIMA',exact:true}).waitFor();
    await page.getByRole('link',{name:'Integrasi BIMA',exact:true}).waitFor();
    await page.getByLabel('Interval (menit)',{exact:true}).fill('15');
    await page.getByRole('button',{name:'Simpan pengaturan'}).click();
    await page.getByText('Pengaturan tersimpan.').waitFor();
    await page.getByRole('button',{name:'Buka login di PC kantor'}).click();
    await page.getByText('Perintah login dikirim ke runner.').waitFor();
    await page.getByRole('button',{name:'Sinkronisasi sekarang'}).click();
    await page.getByText('Sinkronisasi masuk antrean.').waitFor();
    assert.equal(settings.interval,15);
    assert.deepEqual(actions,['settings','login','sync']);
    if(output)await page.screenshot({path:path.join(output,'bima-super-admin.png'),fullPage:true,animations:'disabled'});
    assert.deepEqual(issues,[]);
    console.log('PASS: scope, flag, multi-WO, status colors, incoming identifiers, change expiry, connection states, four layouts and Super Admin controls');
  } finally {
    await browser.close();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
