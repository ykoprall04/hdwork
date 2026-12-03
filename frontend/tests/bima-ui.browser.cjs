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
    {number:'WO069466072',status:'COMPWORK',statusDate:'2026-12-03 11:59:09'},
    {number:'WO069466073',status:'VALSTART',statusDate:'2026-12-03 12:01:00'},
    {number:'WO069466074',status:'STATUS BARU',statusDate:'2026-12-03 12:16:20'}
  ];
  const row = (n, state, ownerId=2, command='order') => ({
    id:`90000000-1000-4000-8000-${String(n).padStart(12,'0')}`, command,
    module:command==='req'?'REQ':'TIAL', status:'IN_PROGRESS',
    ownerId,ownerName:ownerId===2?'HD Uji':'Petugas Lain',version:1,scIn:state==='unsupported'?'DGPS0003-AOi42':'DGPS000'+n,
    receivedAt:date,startedAt:date,decision:null,duplicateOf:null,finalName:null,note:null,escalated:n===1,
    bima:state ? {state,stale:n===5,workorders:state==='found'?workorders:[]} : undefined
  });
  const rows = [row(1,'found'),row(2,'empty'),row(3,'unsupported'),row(4,'unavailable'),row(5,'found',3),row(6,null,2,'req')];
  let role='HD', enabled=true, settings={enabled:true,start:'07:30',stop:'22:00',interval:10};
  const actions=[];
  try {
    const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']});
    await context.addInitScript(()=>{
      sessionStorage.setItem('hdwork:operational:checkin:2','ONLINE');
      window.EventSource=class extends EventTarget{close(){}};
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
        return reply({data:process?rows.filter(row=>(all||row.ownerId===2)&&(!command||row.command===command)):[],page:1,hasMore:false,serverNow:date,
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
    await page.goto(base+'/work/B2C/TIAL');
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
    await page.getByRole('button',{name:'Salin WO069466072'}).click();
    await page.getByText('WO069466072 tersalin',{exact:true}).waitFor({state:'attached'});
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'WO069466072');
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
    const neutral=page.getByText('STATUS BARU',{exact:true}).first();
    const colors={};
    for(const [device,width] of [['desktop',1440],['mobile',390]]) {
      await page.setViewportSize({width,height:950});
      for(const theme of ['light','dark']){
        await page.evaluate(theme=>document.documentElement.classList.toggle('dark',theme==='dark'),theme);
        await complete.waitFor();
        const values=await Promise.all([complete,inProcess,neutral].map(locator=>locator.evaluate(el=>[getComputedStyle(el).color,getComputedStyle(el).backgroundColor])));
        assert.equal(new Set(values.map(x=>x[0])).size,3);
        assert.equal(new Set(values.map(x=>x[1])).size,1);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
        if(device==='desktop')colors[theme]=values[0][0];
        if(output)await page.screenshot({path:path.join(output,`bima-${device}-${theme}.png`),fullPage:true,animations:'disabled'});
      }
    }
    assert.notEqual(colors.light,colors.dark);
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
    console.log('PASS: scope, flag, multi-WO, stale/empty/unsupported, copy, four layouts and Super Admin controls');
  } finally {
    await browser.close();
  }
}
run().catch(error=>{console.error(error);process.exitCode=1;});
