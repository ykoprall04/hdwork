'use strict';

const assert = require('node:assert/strict');
const {createServer} = require('node:http');
const {mkdtemp,rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {test} = require('node:test');
const {chromium} = require('playwright');
const {createBrowser} = require('../../src/bima/browser');
const {collect} = require('../../src/bima/contract');

test('persistent browser gates UI requests, resumes after manual login, and recovers from context loss', {timeout:45_000}, async t => {
  const profile = await mkdtemp(join(tmpdir(),'bima-browser-'));
  const hits = [];
  let signedIn = false, mode = 'ok', owner;
  const validRows = Array.from({length:11},(_,i)=>({
    c_channelid_tsel:'DGPS001', c_wonum:'WO'+i, c_status:'COMPWORK', c_statusdate:'2026-12-03 12:00:00.123'
  }));
  const server = createServer(async (req,res) => {
    if (req.url === '/search') {
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      hits.push({at:Date.now(), body});
      if (mode === 'rate') { res.writeHead(429,{'Retry-After':'90'}); return res.end(); }
      if (!signedIn) { res.writeHead(401); return res.end(); }
      res.setHeader('Content-Type','application/json');
      const offset=(body.page-1)*10;
      return res.end(JSON.stringify({workorders:validRows.slice(offset,offset+10),recordsTotal:11,recordsFiltered:11,totalPages:2}));
    }
    res.setHeader('Content-Type','text/html');
    if (req.url === '/') { res.writeHead(302,{Location:'/sso'}); return res.end(); }
    if (req.url === '/sso') return res.end('<form id="login" action="/simulate-operator"><button>Operator login fixture</button></form>');
    if (req.url.startsWith('/simulate-operator')) {
      signedIn = true; res.writeHead(302,{Location:'/landing'}); return res.end();
    }
    if (req.url === '/landing') return res.end('<main id="ready">Welcome to New WFM <a id="open-workorders" href="/workorders">WORKORDER</a></main>');
    if (req.url === '/workorders' && !signedIn) return res.end('<form id="login"><input type="password"></form>');
    if (req.url === '/workorders') return res.end(`
      <input id="sc"><button id="search">Search</button><button id="next">Next</button>
      <script>
      let page = 1;
      function search(key) {
        return fetch('/search',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({page,pageSize:10,filters:{C_SCORDERNO:key,OTHER:'DEFAULT'},SORT:'DESC',ORDER_BY:'UPDATED'})}).catch(()=>{});
      }
      search('AUTO');
      document.querySelector('#search').onclick=()=>{page=1;search(document.querySelector('#sc').value)};
      document.querySelector('#next').onclick=()=>{page++;search(document.querySelector('#sc').value)};
      </script>`);
    res.writeHead(404); res.end();
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{await owner?.close(); server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); await rm(profile,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const config={
    entry:new URL('/',base), list:new URL('/workorders',base), sso:new URL('/sso',base), search:new URL('/search',base),
    selectors:{landingReady:'#ready',workorderOpen:'#open-workorders',loginRequired:'#login',searchInput:'#sc',searchSubmit:'#search',nextPage:'#next'}
  };
  const launcher={async launchPersistentContext(directory,options) {
    assert.equal(options.headless,false);
    assert.equal(options.channel,'chrome');
    owner=await chromium.launchPersistentContext(directory,{
      ...options,channel:undefined,headless:true, executablePath:process.env.HD_CHROMIUM_PATH||'/usr/bin/chromium', args:['--no-sandbox']
    });
    return owner;
  }};
  const browser=createBrowser(launcher,profile,config);
  await browser.open();
  assert.equal(browser.state(),'LOGIN_REQUIRED');
  assert.equal(new URL(owner.pages()[0].url()).pathname,'/sso');
  await owner.pages()[0].getByRole('button',{name:'Operator login fixture'}).click();
  await owner.pages()[0].waitForURL('**/landing');
  await owner.pages()[0].waitForLoadState('load');
  await browser.inspect();
  await owner.pages()[0].waitForURL('**/workorders');
  await owner.pages()[0].waitForLoadState('load');
  await browser.inspect();
  assert.equal(browser.state(),'READY');
  assert.equal(owner.pages().length,1);
  assert.equal(hits.length,0);
  const result=await collect(['DGPS001'],browser.search);
  assert.equal(result.coverage.DGPS001.length,11);
  assert.equal(hits.length,2);
  assert.ok(hits[1].at-hits[0].at>=1490);
  assert.deepEqual(hits.map(hit=>hit.body.page),[1,2]);
  mode='rate';
  await assert.rejects(collect(['DGPS001'],browser.search),error=>error.code==='RATE_LIMITED' && error.retryAt>Date.now()+85_000);
  mode='ok'; signedIn=false;
  await assert.rejects(collect(['DGPS001'],browser.search),{code:'LOGIN_REQUIRED'});
  await browser.openLogin();
  assert.equal(browser.state(),'LOGIN_REQUIRED');
  await owner.close();
  assert.equal(browser.state(),'BROWSER_FAILED');
  await browser.open();
  assert.equal(browser.state(),'LOGIN_REQUIRED');
  await browser.close();
  assert.equal(browser.state(),'CLOSED');
});
