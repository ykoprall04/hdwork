'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {randomUUID} = require('node:crypto');
const {collect,lookupKey,settings,windowFor,SCOPE,DEFAULT_SETTINGS} = require('../src/bima/contract');
const {createStore,attachSnapshot,eligible} = require('../src/bima/store');
const {createCoordinator} = require('../src/bima/coordinator');
const {createBrowser,browserConfig} = require('../src/bima/browser');
const {EventEmitter} = require('node:events');
const {authorizeRunner,adminRoutes,runnerRoutes} = require('../src/bima/routes');
const {createApiOnlyApp} = require('../src/api-only-app');

const keys = Array.from({length:24},(_,i)=>'DGPS'+String(i).padStart(3,'0'));
const config = {...DEFAULT_SETTINGS,enabled:true};
const workorder = (key, number = 'WO069466072') => ({
  c_channelid_tsel:key,c_scorderno:'IRRELEVANT',c_wonum:number,c_status:'COMPWORK',c_statusdate:'2026-12-03 15:04:05.123'
});
const envelope = (workorders, count = workorders.length) => ({workorders,recordsTotal:count,recordsFiltered:count,totalPages:Math.ceil(count/10)});
const acceptedRow = {module:'TIAL',command:'order',status:'IN_PROGRESS',telegram_timestamp:123,sc_in:' DGPS001 '};

test('scope includes escalation and deduplicates normalized keys without filters or pagination',async () => {
  const store = createStore({readPool:()=>({execute:async sql=>{
    assert.equal(sql, 'SELECT sc_in FROM hd2_orders WHERE '+SCOPE);
    assert.match(sql,/access_module='TIAL'.*command='order'.*telegram_timestamp IS NOT NULL.*status IN \('WAITING','IN_PROGRESS'\)/);
    return [[{sc_in:' DGPS001 '},{sc_in:'DGPS001'},{sc_in:'LP007'},{sc_in:'FMC003'},{sc_in:'DGPS001-AOi4261130084445766cd4480'}]];
  }})});
  assert.deepEqual(await store.scope(),{orders:5,keys:['DGPS001','FMC003','LP007']});
  for(const key of ['dgps001','DGPS001-AOi4261130084445766cd4480','DGPS 001','',null]) assert.equal(lookupKey(key),null);
  assert.equal(eligible({...acceptedRow,escalated:true}),true);
  assert.equal(eligible({...acceptedRow,status:'WAITING'}),true);
  for(const update of [{status:'DONE'},{status:'DUPLICATE'},{status:'FAILED'},{command:'req'},{command:'mo'},{command:'config_psb'},{module:'LOGIC_PSB'},{telegram_timestamp:null}]) {
    assert.equal(eligible({...acceptedRow,...update}),false);
  }
});

test('serial batch/page validation supports multi-WO, exact keys and empty coverage',async () => {
  const seen = [];
  const data = Array.from({length:11},(_,i)=>workorder(keys[0],'WO'+i));
  const result = await collect(keys,async (batch,page)=>{
    seen.push([batch.length,page]);
    return batch.length===1 ? {...envelope([]),totalPages:1} : envelope(page===1?data.slice(0,10):data.slice(10),11);
  });
  assert.deepEqual(seen,[[23,1],[23,2],[1,1]]);
  assert.equal(result.requests,3);
  assert.equal(result.coverage.DGPS000.length,11);
  assert.equal(result.coverage.DGPS000[0].statusDate,'2026-12-03 15:04:05.123');
  assert.deepEqual(result.coverage.DGPS023,[]);
  assert.deepEqual(await collect([],()=>assert.fail('unexpected request')),{coverage:{},requests:0});
});

test('rejects code envelopes, malformed pagination, foreign results and repeated WO across pages',async () => {
  const key = keys[0];
  for(const [response,code] of [
    [{code:200,message:'failure'},'UPSTREAM_APPLICATION'],[{},'INVALID_PAGINATION'],
    [{...envelope([workorder(key)]),totalPages:2},'INVALID_PAGINATION'],
    [envelope([workorder(key.toLowerCase())]),'INVALID_WORKORDER'],
    [envelope([workorder(key),workorder(key)]),'INVALID_WORKORDER']
  ]) await assert.rejects(collect([key],async()=>response),{code});
  const first = Array.from({length:10},(_,i)=>workorder(key,'WO'+i));
  await assert.rejects(collect([key],async (_batch,page)=>envelope(page===1?first:[first[0]],11)),{code:'INVALID_WORKORDER'});
  await assert.rejects(collect([key],async (_batch,page)=>envelope(page===1?first:[],11)),{code:'INVALID_PAGINATION'});
  assert.equal(Object.keys(await collect([key],async()=>envelope([]))).length,2);
});

test('snapshot is transactional and deadline, insert or final metadata failure rolls back',async () => {
  for(const fail of [null,'INSERT','UPDATE','deadline']) {
    let committed = ['old'], pending, released = false;
    const connection = {
      beginTransaction:async()=>{pending=[...committed];},
      execute:async(sql,args)=>{
        const cmd=sql.split(' ')[0];
        if(cmd===fail)throw Error('SQL failed');
        if(cmd==='DELETE')pending=[];
        if(cmd==='INSERT')pending.push(...args.filter((_arg,i)=>i%2===0));
      },
      commit:async()=>{committed=pending;},
      rollback:async()=>{pending=null;},
      release:()=>{released=true;}
    };
    const store=createStore({readPool:()=>({execute:async()=>[[]]}),writePool:()=>({getConnection:async()=>connection})});
    const result=store.publish({DGPS001:[]},{},0,()=>fail!=='deadline');
    if(fail) await assert.rejects(result);
    else await result;
    assert.deepEqual(committed,fail?['old']:['DGPS001']);
    assert.equal(released,true);
  }
});

test('bulk attachment only enriches scoped returned orders and distinguishes empty, unsupported, missing and stale',async () => {
  const orders = [acceptedRow,acceptedRow,{...acceptedRow,sc_in:'LP003'}, {...acceptedRow, sc_in:'LP004'},
    {...acceptedRow,sc_in:'FMC1-AO'},{...acceptedRow,command:'req'},{...acceptedRow,module:'B2B'}];
  const data = orders.map(()=>({}));
  let queries=0;
  const pool = {execute:async (sql,values)=>{
    queries++;
    assert.match(sql,/LEFT JOIN hd2_bima_snapshot/);
    assert.deepEqual(values,['DGPS001','LP003','LP004']);
    return [[{lookup_key:'DGPS001',workorders:[{number:'WO1'}],failure_code:'RATE_LIMITED',failure_ms:1000,completed_ms:500,settings:config},
      {lookup_key:'LP003',workorders:[],failure_code:'RATE_LIMITED',failure_ms:1000,completed_ms:500,settings:config}]];
  }};
  await attachSnapshot(pool,orders,data);
  assert.equal(queries,1);
  assert.deepEqual(data.map(row=>row.bima?.state),['found','found','empty','unavailable','unsupported',undefined,undefined]);
  assert.deepEqual(data.map(row=>row.bima?.stale),[true,true,true,false,false,undefined,undefined]);
});

function scenario(scope = {orders:2,keys:[keys[0]]}) {
  let now = Date.parse('2026-12-03T07:30:00+07:00'), snapshot='last good';
  const id = randomUUID();
  const state = {config,completedAt:null,failure:null,retryAt:0};
  const store = {
    state:async()=>state,
    scope:async()=>scope,
    configure:async next=>{state.config=next;},
    fail:async (code,failedAt,retryAt)=>{Object.assign(state,{failure:code,failedAt,retryAt});},
    publish:async (coverage,metrics,completedAt,allowed)=>{
      assert.equal(allowed(),true);
      snapshot=coverage;
      Object.assign(state,{metrics,completedAt,retryAt:0,failure:null,failedAt:null});
    }
  };
  const coordinator = createCoordinator(store,()=>now);
  return {id,coordinator,state,store,clock:()=>now,snapshot:()=>snapshot, advance:ms=>{now+=ms;},
    jump:time=>{now=Date.parse('2026-12-03T'+time+'+07:00');},
    poll:(status='READY',cycleId)=>coordinator.poll({runnerId:id,state:status,cycleId}),
    finish:(job,result)=>coordinator.finish({runnerId:id,cycleId:job.id,...result})};
}

test('zero valid identifiers skips without leasing or publishing and distinguishes it from a real empty result',async () => {
  const scope={orders:1,keys:[]};
  const s=scenario(scope);
  const oldAt=s.clock()-900_000;
  const oldMetrics={requests:1,totalWO:1};
  Object.assign(s.state,{completedAt:oldAt,metrics:oldMetrics});
  assert.deepEqual(await s.poll(),{active:true,end:windowFor(config,s.clock()).end});
  const status=await s.coordinator.status();
  assert.equal(status.state,'NO_VALID_IDENTIFIERS');
  assert.equal(status.skippedAt,s.clock());
  assert.equal(status.completedAt,oldAt);
  assert.deepEqual(status.metrics,oldMetrics);
  assert.equal(status.canSync,false);
  assert.equal(s.snapshot(),'last good');
  await assert.rejects(s.coordinator.request('sync'),{statusCode:409});
  scope.keys=[keys[0]];
  assert.equal((await s.coordinator.status()).canSync,true);
  await s.coordinator.request('sync');
  const {job}=await s.poll();
  await s.finish(job,{result:{coverage:{[keys[0]]:[]},requests:1}});
  const recovered=await s.coordinator.status();
  assert.equal(recovered.metrics.requests,1);
  assert.equal(recovered.metrics.missing,1);
  assert.equal(recovered.skippedAt,null);
});

test('legacy zero-request publications are displayed as skipped and never as a successful sync',async () => {
  const s=scenario({orders:1,keys:[]});
  const prior=s.clock()-1_000;
  Object.assign(s.state,{completedAt:prior,metrics:{requests:0,totalWO:0}});
  const status=await s.coordinator.status();
  assert.equal(status.completedAt,null);
  assert.equal(status.metrics,null);
  assert.equal(status.skippedAt,prior);
});

test('verified DGPS AOi shape shares the bare lookup key without changing the stored identifier',async () => {
  const key='DGPS'+'0'.repeat(20)+'1';
  const suffix='-AOi0'+'a'.repeat(21);
  const raw=key+suffix;
  for (const other of ['LP'+key.slice(4)+suffix,'FMC'+key.slice(4)+suffix,
    key+suffix.toUpperCase(),key+suffix+'x',key+suffix.slice(0,-1),key+'-AOiABC']) {
    assert.equal(lookupKey(other),null);
  }
  assert.equal(lookupKey(' '+raw+' '),key);
  const store=createStore({readPool:()=>({execute:async()=>[[{sc_in:raw},{sc_in:key}]]})});
  assert.deepEqual(await store.scope(),{orders:2,keys:[key]});
  const row={...acceptedRow,sc_in:raw};
  const data=[{scIn:raw}];
  const pool={execute:async (_sql,params)=>{
    assert.deepEqual(params,[key]);
    return [[{lookup_key:key,workorders:[{number:'WO1',status:'COMPWORK'}],completed_ms:1000,settings:config}]];
  }};
  await attachSnapshot(pool,[row],data,1000);
  assert.equal(row.sc_in,raw);
  assert.equal(data[0].scIn,raw);
  assert.deepEqual(data[0].bima.workorders,[{number:'WO1',status:'COMPWORK'}]);
});

test('WIB boundaries, overlap, midnight and invalid settings',async () => {
  assert.equal(windowFor(config,Date.parse('2026-12-03T00:29:59Z')).active,false);
  assert.equal(windowFor(config,Date.parse('2026-12-03T00:30:00Z')).active,true);
  assert.equal(windowFor(config,Date.parse('2026-12-03T15:00:00Z')).active,false);
  assert.throws(()=>settings({...config,start:'22:00'}),{statusCode:400});
  assert.throws(()=>settings({...config,interval:0}),{statusCode:400});
  const s=scenario();
  s.jump('07:29:59');
  assert.deepEqual(await s.poll(),{active:false});
  s.advance(1000);
  const [{job},other] = await Promise.all([s.poll(),s.poll()]);
  assert.ok(job);
  assert.equal(other.job,undefined);
  await assert.rejects(s.coordinator.request('sync'),{statusCode:409});
  await assert.rejects(s.coordinator.poll({runnerId:randomUUID(),state:'READY'}),{statusCode:409});
  s.jump('22:00:00');
  assert.deepEqual(await s.poll('READY',job.id),{active:false});
  await assert.rejects(s.finish(job,{result:{coverage:{[keys[0]]:[]},requests:1}}),{statusCode:409});
  assert.equal(s.snapshot(),'last good');
});

test('access denial persists across restart and settings changes until explicit admin resume',async () => {
  const s=scenario();
  const {job}=await s.poll();
  await s.finish(job,{failure:'ACCESS_DENIED'});
  const restarted=createCoordinator(s.store,s.clock);
  await restarted.configure({...config,interval:5});
  s.advance(600_000);
  const poll=(state='CLOSED')=>restarted.poll({runnerId:s.id,state});
  assert.deepEqual(await poll(),{active:false,accessPaused:true});
  assert.equal((await restarted.status()).canResume,true);
  await assert.rejects(restarted.request('sync'),{statusCode:409});
  await assert.rejects(restarted.request('login'),{statusCode:409});
  assert.equal(s.snapshot(),'last good');
  await restarted.request('resume-access');
  assert.equal(s.state.failure,'ACCESS_RESUMED');
  assert.ok((await poll('READY')).job);
});

test('navigation denial during login cannot start a job and navigation Retry-After survives restart',async () => {
  const s=scenario();
  const retryAt=s.clock()+90_000;
  assert.deepEqual(await s.coordinator.poll({runnerId:s.id,state:'RATE_LIMITED',retryAt}),{active:false});
  const restarted=createCoordinator(s.store,s.clock);
  const poll=state=>restarted.poll({runnerId:s.id,state});
  assert.deepEqual(await poll('CLOSED'),{active:false});
  assert.equal(s.state.retryAt,retryAt);
  assert.deepEqual(await poll('ACCESS_DENIED'),{active:false,accessPaused:true});
  s.advance(120_000);
  assert.deepEqual(await poll('READY'),{active:false,accessPaused:true});
  assert.equal(s.state.failure,'ACCESS_DENIED');
});

test('fresh snapshot becomes Data lama on login loss and runner failure and recovers on publish',async () => {
  for (const failure of ['LOGIN_REQUIRED','BROWSER_FAILED','OFFLINE']) {
    const s=scenario();
    const {job}=await s.poll();
    await s.finish(job,{result:{coverage:{[keys[0]]:[{number:'WO1',status:'COMPWORK',statusDate:'2026-12-03 07:30:00'}]},requests:1}});
    const read=async()=>{
      const data=[{}];
      const pool={execute:async()=>[[{lookup_key:keys[0],workorders:s.snapshot()[keys[0]],completed_ms:s.state.completedAt,
        failure_code:s.state.failure,failure_ms:s.state.failedAt,settings:config}]]};
      await attachSnapshot(pool,[{...acceptedRow,sc_in:keys[0]}],data,s.clock());
      return data[0].bima;
    };
    assert.equal((await read()).stale,false);
    if (failure==='OFFLINE') {s.advance(26_000); await s.coordinator.status();}
    else {s.advance(1000); await s.poll(failure);}
    assert.equal((await read()).stale,true);
    assert.equal((await read()).workorders[0].number,'WO1');
    s.advance(601_000);
    const next=(await s.poll()).job;
    await s.finish(next,{result:{coverage:{[keys[0]]:[]},requests:1}});
    assert.equal((await read()).stale,false);
  }
});

test('browser treats navigation 403 as denial before considering login, and preserves navigation Retry-After',async () => {
  const now=Date.parse('2026-12-03T07:30:00+07:00');
  for (const status of [403,429]) {
    let navigations=0;
    const page=Object.assign(new EventEmitter(),{setDefaultTimeout(){},isClosed:()=>false,url:()=> 'about:blank',
      goto:async()=>{navigations++;return {status:()=>status,headerValue:async()=> '75'};}});
    const context=Object.assign(new EventEmitter(),{route:async()=>{},pages:()=>[page],close:async()=>{}});
    const browser=createBrowser({launchPersistentContext:async()=>context},'fixture',{
      entry:new URL('https://bima.example/'),sso:new URL('https://sso.example/login'),
      list:new URL('https://work.example/list'),search:new URL('https://work.example/search')
    },()=>now);
    await assert.rejects(browser.open(),status===403?{code:'ACCESS_DENIED'}:{code:'RATE_LIMITED',retryAt:now+75_000});
    assert.equal(navigations,1);
    await browser.close();
  }
});

test('BIMA launches the portal and clicks WORKORDER only on a settled New WFM welcome page',async () => {
  const entry='https://bima.telkom.co.id/';
  const sso='https://insera-sso.telkom.co.id/jw/web/login';
  const list='https://wfm.telkom.co.id/jw/web/userview/new_wfm/v/_/workorderlist';
  const wfmLogin='https://wfm.telkom.co.id/jw/web/login';
  const portal='https://portal.example/welcome';
  const landing='https://wfm.telkom.co.id/jw/web/userview/new_wfm/v/_/home';
  const input={entryUrl:entry,workorderUrl:list,searchUrl:'https://wfm.telkom.co.id/search',
    selectors:{landingReady:'#landing',workorderOpen:'#workorder',loginRequired:'#login',searchInput:'#input',searchSubmit:'#submit',nextPage:'#next'}};
  const config=browserConfig(input,{validateBimaUrls:true});
  for (const url of [sso,wfmLogin]) assert.throws(()=>browserConfig({...input,entryUrl:url},{validateBimaUrls:true}),{code:'CONFIG_INVALID'});
  assert.throws(()=>browserConfig({...input,searchUrl:'https://portal.example/search'},{validateBimaUrls:true}),{code:'CONFIG_INVALID'});
  let current='about:blank', accept=false, complete=true, otp=false;
  const attempts=[], clicks=[], events=[], frame={};
  const page=Object.assign(new EventEmitter(),{setDefaultTimeout(){},isClosed:()=>false,url:()=>current,mainFrame:()=>frame,
    evaluate:async()=>complete,
    locator:selector=>{
      const el={isVisible:async()=>selector==='#login'?[sso,wfmLogin].includes(current):
        ['#landing','#workorder'].includes(selector)?[landing,portal].includes(current):selector.startsWith('input[')?otp:current===list,
      click:async()=>{clicks.push(selector);current=accept?list:wfmLogin;page.emit('framenavigated',frame);}};
      return {...el,first:()=>el};
    },
    goto:async target=>{attempts.push(target);current=sso;page.emit('framenavigated',frame);return {status:()=>200};}});
  const context=Object.assign(new EventEmitter(),{route:async()=>{},pages:()=>[page],close:async()=>{}});
  const browser=createBrowser({launchPersistentContext:async(_profile,options)=>{
    assert.equal(options.chromiumSandbox,true);
    assert.equal(options.args.includes('--no-sandbox'),false);
    return context;
  }},'fixture',config,Date.now,event=>events.push(event));
  await browser.open();
  assert.deepEqual(attempts,[entry]);
  await browser.openLogin();
  current='https://other.example/callback?code=private-test';
  complete=true;
  await browser.inspect();
  current=portal;
  complete=true;
  await browser.inspect();
  current=wfmLogin;
  await browser.inspect();
  current=landing;
  complete=false;
  await browser.inspect();
  complete=true;
  otp=true;
  await browser.inspect();
  otp=false;
  const request={isNavigationRequest:()=>true,frame:()=>frame};
  page.emit('request',request);
  await browser.inspect();
  assert.deepEqual(attempts,[entry]);
  assert.deepEqual(clicks,[]);
  page.emit('requestfinished',request);
  await browser.inspect();
  await browser.inspect();
  assert.deepEqual(attempts,[entry]);
  assert.deepEqual(clicks,['#workorder']);
  assert.equal(browser.state(),'LOGIN_REQUIRED');
  assert.ok(events.some(e=>e.phase==='HANDOFF_REJECTED'));
  await browser.openLogin();
  accept=true;
  current=landing;
  await browser.inspect();
  await browser.inspect();
  assert.equal(browser.state(),'READY');
  current=landing+'?token=private-test#otp-private-test';
  page.emit('framenavigated',frame);
  assert.ok(events.some(e=>e.route==='WFM /jw/web/userview/new_wfm/v/_/home'));
  assert.doesNotMatch(JSON.stringify(events),/private-test|token=|https:/);
  current=wfmLogin;
  await browser.inspect();
  assert.equal(browser.state(),'LOGIN_REQUIRED');
  assert.deepEqual(clicks,['#workorder','#workorder']);
  assert.deepEqual(attempts,[entry,entry,entry]);
  await browser.close();
});

test('failed last page preserves snapshot, login resumes and successful empty results publish',async () => {
  const s=scenario();
  const {job}=await s.poll();
  await s.finish(job,{failure:'LOGIN_REQUIRED'});
  assert.equal((await s.coordinator.status()).state,'LOGIN_REQUIRED');
  assert.equal(s.snapshot(),'last good');
  assert.equal((await s.poll('LOGIN_REQUIRED')).job,undefined);
  s.advance(1000);
  const retry=(await s.poll()).job;
  await s.finish(retry,{result:{coverage:{[keys[0]]:[]},requests:1}});
  assert.deepEqual(s.snapshot(),{[keys[0]]:[]});
  assert.equal(s.state.metrics.missing,1);
  assert.equal((await s.poll('READY',retry.id)).cancel,false);
  await s.coordinator.request('sync');
  const manual=(await s.poll()).job;
  const retryAt=Date.parse('2026-12-03T07:45:00+07:00');
  await s.finish(manual,{failure:'RATE_LIMITED',retryAt});
  assert.deepEqual(s.snapshot(),{[keys[0]]:[]});
  assert.equal(s.state.retryAt,retryAt);
  assert.equal((await s.poll()).job,undefined);
  await assert.rejects(s.coordinator.request('sync'),{statusCode:409});
});

test('runner reports navigation denial before any reopen and does not retry without approval',async () => {
  const {createRunner}=require('../src/bima/runner');
  const {BimaError}=require('../src/bima/contract');
  const s=scenario(), stop=new AbortController();
  let opens=0, polls=0, pauses=0;
  const browser={
    state:()=> 'CLOSED',
    open:async()=>{opens++;throw new BimaError('ACCESS_DENIED');},
    close:async()=>{},
    inspect:async()=>assert.fail('unexpected inspect'),
    search:async()=>assert.fail('unexpected search')
  };
  const api=(action,input)=>{
    assert.equal(action,'poll');
    polls++;
    return s.coordinator.poll(input);
  };
  await createRunner({api,browser,runnerId:s.id,clock:s.clock,pause:async()=>{
    await new Promise(resolve=>setImmediate(resolve));
    s.advance(60_000);
    if(++pauses===5) stop.abort();
  }}).run(stop.signal);
  assert.equal(opens,1);
  assert.equal(polls,5);
  assert.equal(s.state.failure,'ACCESS_DENIED');
});

test('disabled default, admin role/CSRF and the versioned loopback runner authentication',async t => {
  const express=require('express'), app=express();
  const token='a'.repeat(64), env={HDWORK2_BIMA_ENABLED:'true',HDWORK2_BIMA_RUNNER_TOKEN:token};
  const roles={auth:(req,res,next)=>{res.set('Cache-Control','no-store');req.user={role:req.headers['x-role']};next();},
    csrf:req=>{if(req.headers['x-csrf-token']!=='fixture')throw Object.assign(Error(),{statusCode:403});}};
  const s=scenario();
  app.use('/internal/bima',runnerRoutes(s.coordinator,env));
  app.use(express.json());
  app.use('/admin',adminRoutes(s.coordinator,roles,env));
  app.use(createApiOnlyApp({HDWORK2_OPERATIONS_ENABLED:'true',HDWORK2_AUTH_V2:'true',DB_NAME:'hdwork2',FRONTEND_ORIGINS:'https://localhost:8443'}));
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await new Promise(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  for(const role of ['ADMIN','HD','SHOW_ONLY']) assert.equal((await fetch(base+'/admin',{headers:{'x-role':role}})).status,403);
  const headers={'x-role':'SUPER_ADMIN','Content-Type':'application/json'};
  assert.equal((await fetch(base+'/admin',{headers})).headers.get('cache-control'),'no-store');
  assert.equal((await fetch(base+'/admin/settings',{method:'POST',headers,body:JSON.stringify(config)})).status,403);
  headers['x-csrf-token']='fixture';
  assert.equal((await fetch(base+'/admin/settings',{method:'POST',headers,body:JSON.stringify(config)})).status,200);
  const internal={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({runnerId:s.id,state:'CLOSED'})};
  assert.equal((await fetch(base+'/internal/bima/v1/poll',internal)).status,403);
  internal.headers.Authorization='Bearer '+token;
  assert.equal((await fetch(base+'/internal/bima/v1/poll',internal)).status,200);
  await s.poll('ACCESS_DENIED');
  const resume=role=>fetch(base+'/admin/resume-access',{method:'POST',headers:{...headers,'x-role':role},body:'{}'});
  assert.equal((await resume('ADMIN')).status,403);
  assert.equal((await fetch(base+'/admin/resume-access',{method:'POST',headers:{'x-role':'SUPER_ADMIN'}})).status,403);
  assert.equal((await resume('SUPER_ADMIN')).status,200);
  assert.equal(authorizeRunner({socket:{remoteAddress:'192.0.2.1'},headers:{authorization:'Bearer '+token}},token),false);
  delete env.HDWORK2_BIMA_ENABLED;
  assert.equal((await fetch(base+'/internal/bima/v1/poll',internal)).status,404);
  assert.equal((await fetch(base+'/api/operations/bima',{headers})).status,401);
});

test('BIMA grants are additive for operational Web only and reject extra snapshot rights',() => {
  const {policies,reviewOperationalGrants}=require('../src/config/operational-grants');
  const grants=(role)=>Object.entries(policies[role]).map(([table,rights])=>({grant:`GRANT ${rights.join(', ')} ON hdwork2.${table} TO fixture`}));
  const select={grant:'GRANT SELECT ON hdwork2.hd2_bima_snapshot TO fixture'};
  const mutate={grant:'GRANT INSERT, DELETE ON hdwork2.hd2_bima_snapshot TO fixture'};
  const settingsGrant={grant:'GRANT SELECT, UPDATE (settings, completed_ms, metrics, failure_code, failure_ms, retry_ms) ON hdwork2.hd2_bima_state TO fixture'};
  assert.equal(reviewOperationalGrants([...grants('chatRead'),select],'chatRead').ok,true);
  assert.equal(reviewOperationalGrants([...grants('chatWriteFifo'),mutate,settingsGrant],'chatWriteFifo').ok,true);
  assert.equal(reviewOperationalGrants(grants('chatRead'),'chatRead').ok,true);
  assert.equal(reviewOperationalGrants([...grants('chatRead'),mutate],'chatRead').ok,false);
  assert.equal(reviewOperationalGrants([...grants('courier'),select],'courier').ok,false);
  assert.equal(reviewOperationalGrants([...grants('trialWrite'),mutate],'trialWrite').ok,false);
});

test('order list authorizes by module before any snapshot query, including REQ-only accounts',async () => {
  const {reader}=require('../src/operations/read');
  const requests=[];
  const mockOrders=[{...acceptedRow,id:'tial',escalated:1},{...acceptedRow,id:'req',module:'REQ',command:'req'}];
  const completedAt=Date.parse('2026-12-03T07:29:00+07:00');
  const pool={execute:async(sql,params)=>{
    requests.push(sql);
    if(sql.startsWith('SELECT o.id,o.command')) return [mockOrders.filter(row=>params.includes(row.module))];
    if(sql.includes('LEFT JOIN hd2_bima_snapshot')) {
      const empty=mockOrders.length===0;
      assert.deepEqual(params,empty?[]:['DGPS001']);
      if(empty) assert.match(sql,/ON FALSE/);
      return [[{lookup_key:empty?null:'DGPS001',workorders:[{number:'WO123',status:'COMPWORK',statusDate:'upstream'}],
        completed_ms:completedAt,failure_ms:null,settings:config,metrics:{requests:1,uniqueKeys:1}}]];
    }
    return [[]];
  }};
  const service={workStatus:state=>{
    assert.equal(state.config.enabled,true);
    return {state:'CONNECTED',completedAt:state.completedAt};
  }};
  const query={area:'TIAL',tab:'process',mine:'false'};
  const account={id:4,role:'SHOW_ONLY',modules:['REQ']};
  const restricted=await reader(pool,service).list(query,account);
  assert.deepEqual(restricted.data.map(row=>row.id),['req']);
  assert.equal(restricted.data[0].bima,undefined);
  assert.equal(restricted.bimaStatus,undefined);
  assert.equal(requests.some(sql=>sql.includes('hd2_bima_snapshot')),false);
  account.modules.push('TIAL');
  const authorized=await reader(pool,service).list(query,account);
  assert.deepEqual(authorized.bimaStatus,{state:'CONNECTED',completedAt});
  assert.deepEqual(authorized.data[0].bima.workorders,[{number:'WO123',status:'COMPWORK'}]);
  assert.equal(authorized.data[0].escalated,true);
  const off=await reader(pool).list(query,account);
  assert.deepEqual(off.bimaStatus,{state:'DISABLED',completedAt:null});
  assert.equal(off.capabilities.bima,undefined);
  assert.equal(off.data[0].bima,undefined);
  mockOrders.length=0;
  const empty=await reader(pool,service).list(query,account);
  assert.deepEqual(empty.data,[]);
  assert.deepEqual(empty.bimaStatus,{state:'CONNECTED',completedAt});
});

test('runner idles while disabled, waits for manual auth, then fences a running search at close of day',async () => {
  const {createRunner}=require('../src/bima/runner');
  const s=scenario(), stop=new AbortController();
  let state='CLOSED', opens=0, closes=0, searches=0, round=0, authenticated=false;
  s.jump('07:29:59');
  const browser={
    state:()=>state,
    open:async()=>{opens++; state='LOGIN_REQUIRED';},
    inspect:async()=>{state=authenticated?'READY':'LOGIN_REQUIRED';},
    close:async()=>{closes++; state='CLOSED';},
    search:async(_batch,_page,signal)=> {
      searches++;
      return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
    }
  };
  const api=(action,body)=>s.coordinator[action](body);
  const now=()=>Date.parse(round>=4?'2026-12-03T22:00:00+07:00':'2026-12-03T07:30:00+07:00');
  await createRunner({api,browser,clock:now,pause:async()=>{
    await new Promise(resolve=>setImmediate(resolve));
    round++;
    if(round===1) {
      assert.equal(opens,0);
      s.jump('07:30:00');
    }
    if(round===2) {
      assert.equal(state,'LOGIN_REQUIRED');
      assert.equal(searches,0);
      authenticated=true;
    }
    if(round===4) {
      assert.equal(searches,1);
      assert.equal(s.snapshot(),'last good');
      s.jump('22:00:00');
    }
    if(round===5) stop.abort();
  }}).run(stop.signal);
  assert.equal(opens,1);
  assert.ok(closes>=1);
  assert.equal(state,'CLOSED');
  assert.equal(s.snapshot(),'last good');
});

test('WAITING and picked order share the published lookup, terminal orders are excluded', async () => {
  const key='DGPS'+'0'.repeat(20)+'1';
  const queued={...acceptedRow,sc_in:key+'-AOi0'+'a'.repeat(21),status:'WAITING'};
  const picked={...acceptedRow,sc_in:key,escalated:true};
  const data=[{},{},{},{}];
  let calls=0;
  const pool={execute:async (_sql,values)=>{
    calls++;
    assert.deepEqual(values,[key]);
    return [[{lookup_key:key,workorders:[{number:'WO7',status:'COMPWORK'}],settings:config,completed_ms:1000}]];
  }};
  await attachSnapshot(pool,[queued,picked,{...picked,status:'DONE'},{...picked,status:'FAILED'}],data,1001);
  assert.equal(calls,1);
  assert.deepEqual(data[0],data[1]);
  assert.deepEqual(data[2],{});
  assert.deepEqual(data[3],{});
});

test('snapshot preserves change time per normalized key and WO through unchanged polls and legacy rows', async () => {
  const wo = (number,status) => ({number,status,statusDate:'2026-12-03 07:30:00'});
  let previous = { DGPS1:[wo('WO1','STARTWORK'),wo('WO2','COMPWORK')], DGPS2:[wo('WO1','WORKFAIL')] };
  let pending;
  const reader={execute:async sql=>{
    assert.equal(sql,'SELECT lookup_key,workorders FROM hd2_bima_snapshot');
    return [Object.entries(previous).map(([lookup_key,rows])=>({lookup_key,workorders:JSON.stringify(rows)}))];
  }};
  const writer={getConnection:async()=>({
    beginTransaction:async()=>{pending={};},
    execute:async(sql,values)=>{
      if(sql.startsWith('INSERT'))for(let i=0;i<values.length;i+=2)pending[values[i]]=JSON.parse(values[i+1]);
    },
    commit:async()=>{previous=pending;}, rollback:async()=>{}, release(){}
  })};
  const store=createStore({readPool:()=>reader,writePool:()=>writer});
  const started = 10_000;
  const next={DGPS1:[wo('WO1','COMPWORK'),wo('WO2','COMPWORK'),wo('WO3','WORKFAIL')],DGPS2:[]};
  await store.publish(next,{},started,()=>true);
  assert.deepEqual(previous.DGPS1[0].change,{from:'STARTWORK',at:started});
  assert.equal(previous.DGPS1[1].change,undefined);
  assert.equal(previous.DGPS1[2].change,undefined);
  await store.publish(next,{},started+599_999,()=>true);
  assert.equal(previous.DGPS1[0].change.at,started);
  const attach=async now=>{
    const data=[{}];
    const row={...acceptedRow,sc_in:'DGPS1'};
    await attachSnapshot({execute:async()=>[[{
      lookup_key:'DGPS1',workorders:previous.DGPS1,settings:config,completed_ms:started
    }]]},[row],data,now);
    return data[0].bima.workorders[0];
  };
  assert.deepEqual((await attach(started+599_999)).change,{from:'STARTWORK',at:started});
  assert.equal((await attach(started+600_000)).change,undefined);
  await store.publish(next,{},started+600_000,()=>true);
  assert.equal(previous.DGPS1[0].change,undefined);
});

test('operator BIMA state is a read-only projection of the runner, schedule and last success', async () => {
  const s=scenario();
  const read=()=>s.coordinator.workStatus(s.state,s.clock());
  assert.deepEqual(read(),{state:'FAILED',completedAt:null});
  s.jump('07:29:59');
  assert.equal(read().state,'OUTSIDE_HOURS');
  s.advance(1_000);
  await s.poll('STARTING');
  assert.equal(read().state,'NOT_SYNCED');
  await s.poll('LOGIN_REQUIRED');
  assert.equal(read().state,'LOGIN_REQUIRED');
  const {job}=await s.poll();
  assert.equal(read().state,'SYNCING');
  await s.finish(job,{result:{coverage:{[keys[0]]:[]},requests:1}});
  assert.deepEqual(read(),{state:'CONNECTED',completedAt:s.clock()});
  s.advance(25_001);
  assert.equal(read().state,'FAILED');
  assert.equal(s.state.failure,null,'the projection must not modify coordinator storage');
  await s.poll('ACCESS_DENIED');
  assert.equal(read().state,'ACCESS_DENIED');
  await s.coordinator.request('resume-access');
  await s.coordinator.configure({...config,enabled:false});
  assert.equal(read().state,'DISABLED');
  const empty=scenario({orders:1,keys:[]});
  await empty.poll();
  assert.equal(empty.coordinator.workStatus(empty.state,empty.clock()).state,'NO_VALID_IDENTIFIERS');
});
