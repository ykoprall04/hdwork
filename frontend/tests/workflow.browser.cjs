const {chromium}=require('playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({headless:true,executablePath:process.env.HD_CHROMIUM_PATH||undefined,args:process.platform==='linux'?['--no-sandbox']:[]});try{
 const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']}),page=await context.newPage();page.setDefaultTimeout(12000);
 const id='10000001-1000-4000-8000-000000000001',dup='10000002-1000-4000-8000-000000000001',second='10000003-1000-4000-8000-000000000001',other='10000004-1000-4000-8000-000000000001',privateSecond='10000005-1000-4000-8000-000000000001';
 const make=(id)=>({id,command:'order',module:'TIAL',status:'WAITING',decision:null,duplicateOf:null,ownerId:null,ownerName:null,finalName:null,version:0,scIn:'SC-'+id.slice(0,8),inet:'000123450001',inetMasked:'••••0001',snOnt:'SYNTHETIC-SN',receivedAt:'2026-11-07T12:00:00Z',startedAt:null,finishedAt:null,note:null});
 const privateMany=Array.from({length:30},(_,i)=>({...make(`20000000-1000-4000-8000-${String(i+1).padStart(12,'0')}`),status:'IN_PROGRESS',ownerId:2,ownerName:'HD Test',startedAt:'2026-11-07T12:10:00Z'}));
 const rows=[make(id),{...make(dup),status:'DUPLICATE',duplicateOf:id},make(second),{...make(privateSecond),status:'IN_PROGRESS',ownerId:2,ownerName:'HD Test',startedAt:'2026-11-07T12:20:00Z'},...privateMany,{...make(other),status:'IN_PROGRESS',ownerId:3,ownerName:'Other HD',startedAt:'2026-11-07T12:30:00Z'}];let viewer=false,exportState='waiting',takeoverConflict=true;const calls=[],mutations=[],chatSends=[],photoSends=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
 const noteStore=new Map(),incomingSequences=new Map();let noteFailure=false,summaryFailure=false,chatFailure=false,holdNote;const noteWrites=[];
 let modules=['TIAL','REQ','LOGIC_PSB','LOGIC_MO'];
 const permits = (order, area) => modules.includes(order.module) && (
  area==='TIAL' ? ['TIAL','REQ'].includes(order.module) : area==='LOGIC' ? ['LOGIC_PSB','LOGIC_MO'].includes(order.module) : true
 );
 const waiting = area => rows.filter(order=>order.status==='WAITING'&&permits(order,area)).length;
 const newReplies = id => [].concat(incomingSequences.get(id)??[]);
 const baseline = Array.from({length:20},(_,i)=>String(2*i+2));
 const capture = name => process.env.HD_B2C_UX_CAPTURE_DIR && page.screenshot({
  path: process.env.HD_B2C_UX_CAPTURE_DIR + '/' + name + '.png', animations:'disabled'
 });
 const originalMessage=orderId=>'ORIGINAL '+orderId+'\n'+('Pesan lengkap dengan data sintetis untuk memeriksa area scroll mandiri.\n'.repeat(40));
 const chatFixtures=orderId=>[{id:'original-'+orderId,direction:'IN',text:originalMessage(orderId),userName:'Customer',at:new Date().toISOString(),status:'RECEIVED',telegramMessageId:'tg-original',replyTo:null,attempts:0},...Array.from({length:40},(_,index)=>({id:`message-${orderId}-${index}`,sequence:String(index+2),direction:index%2?'OUT':'IN',text:`Conversation ${orderId} ${index} `+'isi pesan sintetis '.repeat(8),userName:index%2?'HD Test':'Customer',at:new Date(Date.now()+index).toISOString(),status:'RECEIVED',telegramMessageId:`tg-${index}`,replyTo:'tg-original',attempts:0})),...newReplies(orderId).map((sequence,index,all)=>({
  id:'latest-'+orderId+'-'+sequence,sequence,direction:'IN',
  text:(index===all.length-1?'Latest incoming ':'Earlier incoming ')+orderId,
  userName:'Customer',at:new Date().toISOString(),status:'RECEIVED',
  telegramMessageId:'tg-'+sequence,replyTo:'tg-original',attempts:0
 }))];
 await context.addInitScript(()=>{sessionStorage.setItem('hdwork:operational:checkin:2','ONLINE');window.__sounds=0;window.AudioContext=class{
  state='running';currentTime=0;destination={};async resume(){} async close(){}
  createOscillator(){return {frequency:{},connect(){},start(){window.__sounds++;},stop(){}};}
  createGain(){return {connect(){},gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}};}
 };window.__sources=[];window.EventSource=class extends EventTarget{constructor(){super();window.__sources.push(this);setTimeout(()=>this.onopen?.(),0);}close(){this.__closed=true;};};});
 const user=()=>({id:2,name:'HD Test',username:'synthetic',role:viewer?'SHOW_ONLY':'HD',city_id:null,modules});
 await context.route('**/api/**',async route=>{const req=route.request(),url=new URL(req.url());const headers={'access-control-allow-origin':req.headers().origin||'http://127.0.0.1:5192','access-control-allow-credentials':'true','access-control-allow-headers':'Content-Type,X-CSRF-Token','access-control-allow-methods':'GET,POST,OPTIONS'};const reply=(json,status=200)=>route.fulfill({headers,json,status});if(req.method()==='OPTIONS')return route.fulfill({headers,status:204});assert.equal(req.headers().authorization,undefined);calls.push({path:url.pathname,query:Object.fromEntries(url.searchParams)});
 if(url.pathname==='/api/auth/me')return reply({success:true,data:user(),csrf:'a'.repeat(64)});
 if(url.pathname.startsWith('/api/operations/chat/')&&url.pathname.endsWith('/photos')){photoSends.push(req.postDataJSON());return reply({success:true});}
 if(url.pathname.startsWith('/api/operations/chat/')&&url.pathname.endsWith('/messages')){const chatId=url.pathname.split('/')[4];if(req.method()==='POST'){chatSends.push({id:chatId,body:req.postDataJSON()});return reply({success:true});}if(chatFailure)return reply({message:'Synthetic history unavailable'},503);const all=chatFixtures(chatId),end=all.length-(Number(url.searchParams.get('page')||1)-1)*25;return reply({data:end>0?all.slice(Math.max(0,end-25),end):[],hasMore:end>25,routeActive:true,photosEnabled:true});}
 if(url.pathname==='/api/operations/chat/incoming-summary'){if(summaryFailure)return reply({message:'Synthetic summary unavailable'},503);return reply({data:rows.filter(o=>o.status==='IN_PROGRESS'&&o.ownerId===2&&permits(o,url.searchParams.get('area'))).map(o=>({id:o.id,sequence:newReplies(o.id).at(-1)||'40',sequences:[...baseline,...newReplies(o.id)]}))});}
 if(url.pathname==='/api/operations/order-notes')return reply({data:(url.searchParams.get('ids')||'').split(',').map(id=>({id,text:noteStore.get(id)||'',updatedAt:null,updatedBy:null}))});
 if(url.pathname.endsWith('/hd-note')){assert.equal(req.headers()['x-csrf-token'],'a'.repeat(64));if(noteFailure)return reply({message:'Synthetic note save failed'},503);const id=url.pathname.split('/')[4],text=req.postDataJSON().text.trim();const pending=holdNote;holdNote=undefined;if(pending)await pending;noteStore.set(id,text);noteWrites.push({id,text});return reply({success:true,text});}
 if(url.pathname==='/api/operations/people')return reply({data:[{id:2,name:'HD Test'},{id:3,name:'Other HD'}],hasMore:false,page:1});
 if(url.pathname==='/api/operations/overview')return reply({all:{total:3,waiting:1,process:1,done:0,failed:1,averageDurationSeconds:0},TIAL:{total:2,waiting:1,process:1,done:0,failed:0,averageDurationSeconds:0},LOGIC:{total:1,waiting:0,process:0,done:0,failed:1,averageDurationSeconds:0}});
 if(url.pathname==='/api/operations/recap')return reply({data:{total:3,waiting:waiting(url.searchParams.get('area')),process:1,done:0,failed:1,averageDurationSeconds:0}});
 if(url.pathname==='/api/operations/exports'){assert.equal(req.headers()['x-csrf-token'],'a'.repeat(64));exportState='waiting';return reply({id:'10000009-1000-4000-8000-000000000001'});}
 if(url.pathname.endsWith('/status')&&url.pathname.includes('/exports/'))return reply({state:exportState,rows:2});
 if(url.pathname.includes('/exports/')){exportState='done';return route.fulfill({headers:{...headers,'content-type':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':'attachment; filename="hdwork-orders.xlsx"'},body:Buffer.from('synthetic-download-fixture')});}
 if(url.pathname.endsWith('/actions')){assert.equal(viewer,false);assert.equal(req.headers()['x-csrf-token'],'a'.repeat(64));const body=req.postDataJSON(),o=rows.find(o=>url.pathname.includes(o.id));assert.equal(body.version,o.version);mutations.push(body);if(body.action==='TAKEOVER'&&takeoverConflict){takeoverConflict=false;o.ownerId=4;o.ownerName='Concurrent HD';o.version++;return reply({message:'Order berubah saat akan diambil alih.'},409);}switch(body.action){case 'PICK':case 'TAKEOVER':case 'CONTINUE_DUPLICATE':o.status='IN_PROGRESS';o.ownerId=2;o.ownerName='HD Test';o.startedAt=new Date().toISOString();if(body.action==='CONTINUE_DUPLICATE')o.decision='CONTINUE_CHECK';break;case 'ESCALATE':o.escalated=true;break;case 'DONE':o.status='DONE';o.note=body.note;break;case 'FAILED':assert.ok(body.note.trim());o.status='FAILED';break;case 'REJECT_DUPLICATE':o.status='DUPLICATE';o.decision='REJECT_DUPLICATE';break;case 'REOPEN':assert.equal(body.confirm,true);if(o.decision==='REJECT_DUPLICATE'){o.status='DUPLICATE';o.decision=null;o.ownerId=null;}else{o.status='IN_PROGRESS';o.ownerId=2;o.ownerName='HD Test';}break;}o.version++;return reply({success:true});}
 if(url.pathname==='/api/operations/orders'){const p=Number(url.searchParams.get('page')),tab=url.searchParams.get('tab');let data=rows.filter(o=>tab==='process'?o.status==='IN_PROGRESS':tab==='finished'?['DONE','FAILED'].includes(o.status)||(o.status==='DUPLICATE'&&o.decision==='REJECT_DUPLICATE'):o.status==='WAITING'||o.status==='DUPLICATE'&&!o.decision).filter(o=>permits(o,url.searchParams.get('area')));if(tab==='process'&&url.searchParams.get('mine')!=='false'){data=data.filter(o=>String(o.ownerId)==='2');const start=(p-1)*10;return reply({data:data.slice(start,start+10),page:p,hasMore:start+10<data.length,capabilities:{escalate:true},serverNow:new Date().toISOString()});}if(tab==='incoming')data=data.filter(o=>p===2?o.id===second:o.id!==second);return reply({data,page:p,hasMore:tab==='incoming'&&p===1,capabilities:{escalate:true},serverNow:new Date().toISOString()});}
 if(url.pathname.startsWith('/api/operations/orders/')){const o=rows.find(o=>url.pathname.endsWith(o.id));return reply({data:o,originalMessage:originalMessage(o.id),requestText:originalMessage(o.id),capabilities:{escalate:true,completionConfirmation:true},previous:o.duplicateOf?rows[0]:null,history:[{id:'event1',action:o.status,actor:'HD Test',at:new Date().toISOString(),note:o.note,from:'WAITING',to:o.status}],page:1,hasMore:false,serverNow:new Date().toISOString()});}
 throw Error('Unexpected mock '+url.pathname);
 });
 const base=process.env.HD_PREVIEW_URL||'http://127.0.0.1:5192';const live=async event=>page.evaluate(event=>window.__sources.filter(s=>!s.__closed).forEach(s=>s.dispatchEvent(new MessageEvent('change',{data:JSON.stringify(event)}))),event);
 await page.goto(base+'/work/B2C/TIAL');await page.getByRole('button',{name:'PICK',exact:true}).waitFor();assert.equal(await page.locator('.op-status-bar').count(),0);assert.equal(await page.locator('.op-counts').count(),0);assert.equal(await page.getByRole('heading',{name:'Daftar pekerjaan TIAL',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:/Suara/}).count(),0);for(const label of ['ORDER MASUK','DUPLIKAT MENUNGGU','PROSES CEK','SELESAI'])assert.equal(await page.getByRole('navigation',{name:'Status pekerjaan'}).getByRole('button',{name:new RegExp('^'+label)}).count(),1);await page.getByRole('button',{name:'Menu akun'}).click();assert.equal(await page.getByLabel('Status kerja').inputValue(),'ONLINE');await page.getByLabel('Status kerja').selectOption('SIBUK');await page.waitForURL('**/jobs');await page.goto(base+'/work/B2C');await page.getByRole('button',{name:/Suara nonaktif/}).click();await live({eventId:'1',arrival:true,arrivalCount:1,arrivalModules:{TIAL:1},modules:['TIAL']});await page.waitForFunction(()=>window.__sounds===1);await page.goto(base+'/work/B2C/TIAL');await page.getByRole('button',{name:'PICK',exact:true}).waitFor();
 assert.deepEqual(await page.getByRole('columnheader').allTextContents(),['Identifier order','Kategori','Status','Petugas','Waktu masuk','Aksi']);
 assert.equal(await page.locator('.op-incoming-command[data-command="order"]').first().innerText(),'/ORDER');
 assert.match(await page.locator('td[data-label="Waktu masuk"]').first().innerText(),/^\d+ menit$/);
 const initialViewport=page.viewportSize();
 for(const width of [1280,360]){
  await page.setViewportSize({width,height:900});
  const pick=page.getByRole('button',{name:'PICK',exact:true});
  const layout=await pick.evaluate(button=>{
   const link=button.closest('tr').querySelector('a');
   const label=link.textContent;
   const before=button.getBoundingClientRect();
   try{
    link.textContent='DGPS'.repeat(180);
    const longLink=link.getBoundingClientRect(),after=button.getBoundingClientRect();
    const detailsAligned=innerWidth<768||[...button.closest('tr').querySelectorAll('.op-incoming-line')].every(cell=>{
     const bounds=cell.getBoundingClientRect();
     return Math.abs(bounds.top+bounds.height/2-(after.top+after.height/2))<2;
    });
    return {detailsAligned,compact:longLink.height<=24&&link.scrollWidth>link.clientWidth,w:after.width,h:after.height,x:Math.abs(after.right-before.right)};
   }finally{link.textContent=label;}
  });
  assert.ok(layout.detailsAligned&&layout.compact&&layout.w===58&&layout.h===28&&layout.x<2,JSON.stringify({width,...layout}));
 }
 await page.setViewportSize(initialViewport);
 await page.getByRole('button',{name:'Berikutnya',exact:true}).click();await page.getByRole('link',{name:'SC-'+second.slice(0,8),exact:true}).waitFor();const refreshPage=page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/operations/orders'&&url.searchParams.get('page')==='2';});await live({arrival:true,changed:false,modules:['TIAL']});await refreshPage;await page.getByRole('button',{name:'Sebelumnya'}).click();assert.equal(await page.getByRole('button',{name:'Ada order baru'}).count(),0);await page.getByRole('button',{name:'PICK',exact:true}).click();await page.getByRole('button',{name:'PROSES CEK',exact:true}).click();
 await page.getByRole('columnheader',{name:'Identifier Order',exact:true}).waitFor();assert.equal(await page.getByLabel('Tanggal mulai').count(),0);assert.equal(await page.getByLabel('Tanggal akhir').count(),0);assert.equal(await page.getByRole('button',{name:/reset filter/i}).count(),0);assert.deepEqual(await page.getByRole('columnheader').allTextContents(),['Identifier Order','Keterangan','Kategori','Durasi','Catatan','Aksi']);assert.equal(await page.getByRole('link',{name:'SC-'+id.slice(0,8),exact:true}).count(),1);assert.equal(await page.getByRole('link',{name:'SC-'+other.slice(0,8),exact:true}).count(),0);
 await page.getByText('Filter lanjutan',{exact:true}).click();await page.getByLabel('Cakupan proses').selectOption('false');await page.getByRole('link',{name:'SC-'+other.slice(0,8),exact:true}).waitFor();assert.equal(await page.getByRole('columnheader').count(),6);assert.equal(await page.getByRole('columnheader',{name:'Petugas'}).count(),0);
 const ownRow=page.getByRole('link',{name:'SC-'+id.slice(0,8),exact:true}).locator('xpath=ancestor::tr');assert.equal(await ownRow.getByRole('button',{name:'AMBIL ALIH',exact:true}).count(),0);await ownRow.getByText('ORDER BARU',{exact:true}).waitFor();
 const otherRow=page.getByRole('link',{name:'SC-'+other.slice(0,8),exact:true}).locator('xpath=ancestor::tr');await otherRow.getByText('Petugas: Other HD',{exact:true}).waitFor();assert.equal(await otherRow.getByRole('button',{name:/Buka percakapan/}).count(),1);
 await ownRow.getByText('000123450001',{exact:true}).waitFor();
 assert.equal(await ownRow.getByText('INET/TELP:',{exact:false}).count(),0);
 await context.grantPermissions(['clipboard-read','clipboard-write']);
 await ownRow.getByRole('button',{name:'Salin identifier order',exact:true}).click();
 await ownRow.getByText('Identifier tersalin.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'SC-'+id.slice(0,8));
 assert.equal(await otherRow.getByRole('textbox',{name:'Catatan'}).getAttribute('readonly'),'');
 const tableNote=ownRow.getByRole('textbox',{name:'Catatan'});
 assert.equal(await tableNote.getAttribute('placeholder'),'CATATAN');
 const savedTableNote=page.waitForResponse(response=>response.ok()&&response.url().endsWith('/hd-note'));
 await tableNote.fill('Catatan dari tabel');
 await page.getByRole('columnheader',{name:'Catatan',exact:true}).click();
 await savedTableNote;
 assert.deepEqual(noteWrites.at(-1),{id,text:'Catatan dari tabel'});
 const openedConversation=page.locator('.op-work-panel[role="dialog"]');
 const actionDialog=page.locator('dialog[open]');
 const takeover=openedConversation.getByRole('button',{name:'AMBIL ALIH',exact:true});
 const beforeTakeover=mutations.length;
 await otherRow.getByRole('button',{name:/Buka percakapan/}).click();
 await takeover.click();
 await actionDialog.getByText('Ambil alih order ini dari Other HD?',{exact:true}).waitFor();
 await actionDialog.getByRole('button',{name:'Batal',exact:true}).click();
 assert.equal(mutations.length,beforeTakeover);
 await takeover.click();
 await actionDialog.getByRole('button',{name:'Konfirmasi Ambil Alih',exact:true}).click();
 await openedConversation.getByRole('alert').getByText(/Order sudah berubah atau diambil petugas lain/).waitFor();
 await otherRow.getByText('Petugas: Concurrent HD',{exact:true}).waitFor();
 assert.equal(mutations.at(-1).action,'TAKEOVER');
 await takeover.click();
 await actionDialog.getByText('Ambil alih order ini dari Concurrent HD?',{exact:true}).waitFor();
 await actionDialog.getByRole('button',{name:'Konfirmasi Ambil Alih',exact:true}).click();
 await otherRow.getByText('Petugas: HD Test',{exact:true}).waitFor();
 await openedConversation.getByRole('button',{name:'DONE',exact:true}).waitFor();
 await openedConversation.getByRole('button',{name:'Tutup panel order'}).click();
  await page.getByLabel('Cakupan proses').selectOption('true');await page.getByRole('link',{name:'SC-'+id.slice(0,8),exact:true}).click();await page.getByRole('heading',{name:'Pekerjaan Saya',exact:true}).waitFor();await page.getByRole('heading',{name:'Detail Pekerjaan',exact:true}).waitFor();const columns=await page.locator('.op-process-workspace').evaluate(node=>[...node.querySelectorAll(':scope > :is(.op-process-work-list,.op-process-detail)')].map(child=>child.getBoundingClientRect().width));assert.ok(columns.length===2&&Math.abs(columns[0]/columns[1]-3/7)<0.03);assert.equal(await page.getByRole('heading',{name:'SC-'+id.slice(0,8),exact:true}).count(),0);assert.equal(await page.getByRole('link',{name:/Detail Order/}).count(),0);assert.equal(await page.getByRole('button',{name:/SC-10000005/}).count(),1);assert.equal(await page.getByRole('button',{name:/SC-10000004/}).count(),1);assert.ok(calls.some(c=>c.path==='/api/operations/orders'&&c.query.tab==='process'&&c.query.mine==='true'&&c.query.page==='3'));const original=originalMessage(id);const originalArea=page.getByLabel('Pesan asli Telegram');await originalArea.getByText(original,{exact:true}).waitFor();assert.equal(await originalArea.getByText(original,{exact:true}).count(),1);assert.ok(await originalArea.evaluate(node=>node.scrollHeight>node.clientHeight));const chatHistory=page.getByLabel('Pesan percakapan');await chatHistory.getByText('Conversation '+id,{exact:false}).first().waitFor();assert.equal(await chatHistory.getByText(original,{exact:true}).count(),0);assert.equal(await page.getByRole('heading',{name:'Live chat order'}).count(),0);const right=page.locator('.op-process-detail'),history=page.locator('.op-chat-history'),actions=page.locator('.op-chat-action-bar');assert.equal(await history.evaluate(node=>getComputedStyle(node).overflowY),'auto');assert.ok(await history.evaluate(node=>node.scrollHeight>node.clientHeight));assert.equal(await page.getByLabel('Balasan',{exact:true}).getAttribute('rows'),'2');await actions.scrollIntoViewIfNeeded();const panelBox=await right.boundingBox(),actionsBox=await actions.boundingBox();assert.ok(panelBox&&actionsBox&&actionsBox.y+actionsBox.height<=panelBox.y+panelBox.height);assert.ok(await page.locator('.op-process-work-items').evaluate(node=>getComputedStyle(node).overflowY==='auto'&&node.scrollHeight>node.clientHeight));const detailNote=page.getByRole('textbox',{name:'Catatan'});
 await detailNote.fill('Internal batch3 note');
 noteFailure=true;
 await page.getByText('Synthetic note save failed',{exact:false}).waitFor();
 assert.equal(await detailNote.inputValue(),'Internal batch3 note');
 noteFailure=false;
 const actionCount=mutations.length,sendCount=chatSends.length;
 const savedNote=page.waitForResponse(response=>response.ok()&&response.url().endsWith('/hd-note'));
 await page.getByRole('button',{name:'Coba simpan lagi',exact:true}).click();
 await savedNote;
 assert.equal(noteStore.get(id),'Internal batch3 note');
 assert.equal(mutations.length,actionCount);assert.equal(chatSends.length,sendCount);
  const desktopViewport=page.viewportSize();
  await page.setViewportSize({width:1280,height:640});
  const selectedWork=page.locator('.op-process-work-items button[data-selected="true"]');
  await selectedWork.getByText('INET 000123450001',{exact:true}).waitFor();
  await selectedWork.getByText('SN SYNTHETIC-SN',{exact:true}).waitFor();
  const detailContent=right.locator('.op-work-panel-content');
  assert.ok(await detailContent.evaluate(node=>node.scrollHeight<=node.clientHeight+1));
  await detailContent.evaluate(node=>{node.scrollTop=0;});
  const beforeScroll=await actions.boundingBox();
  assert.ok(beforeScroll&&beforeScroll.y+beforeScroll.height<=640,JSON.stringify([beforeScroll,await right.boundingBox(),await page.locator(".op-process-workspace").boundingBox()]));
  for(const name of ['DONE','ESKALASI','GAGAL']){
   const button=await actions.getByRole('button',{name,exact:true}).boundingBox();
   assert.ok(button&&button.y>=beforeScroll.y&&button.y+button.height<=640);
  }
  await detailContent.evaluate(node=>{node.scrollTop=node.scrollHeight;});
  assert.deepEqual(await actions.boundingBox(),beforeScroll);
  await page.setViewportSize(desktopViewport);
  incomingSequences.set(id,'44');chatFailure=true;await live({changed:true,modules:['TIAL']});await page.getByText('Synthetic history unavailable',{exact:true}).waitFor();await page.locator('.op-process-work-items').getByRole('img',{name:'1 pesan baru belum dibaca'}).waitFor();assert.equal(await page.evaluate(id=>localStorage.getItem('hdwork2:incoming-cursor:2:'+id),id),'40');chatFailure=false;await live({changed:true,modules:['TIAL']});await chatHistory.getByText('Latest incoming '+id,{exact:true}).waitFor({state:'attached'});assert.equal(await page.evaluate(id=>localStorage.getItem('hdwork2:incoming-cursor:2:'+id),id),'40');await chatHistory.getByText('Latest incoming '+id,{exact:true}).scrollIntoViewIfNeeded();await page.waitForFunction(id=>localStorage.getItem('hdwork2:incoming-cursor:2:'+id)==='44',id);
  const privateList=page.locator('.op-process-work-items li');
  assert.equal(await privateList.filter({hasText:'SC-10000001'}).getByText('ORDER BARU',{exact:true}).count(),0);
  await privateList.filter({hasText:'SC-10000005'}).getByText('ORDER BARU',{exact:true}).waitFor();
  const orderBeforeMessage=await privateList.locator('button > span:first-child > span:first-child').allTextContents();
  incomingSequences.set(privateSecond,'42');await live({changed:true,modules:['TIAL']});
  await privateList.filter({hasText:'SC-10000005'}).getByRole('img',{name:'1 pesan baru belum dibaca'}).waitFor();
  assert.deepEqual(await privateList.locator('button > span:first-child > span:first-child').allTextContents(),orderBeforeMessage);assert.equal(await page.evaluate(id=>localStorage.getItem('hdwork2:incoming-cursor:2:'+id),privateSecond),'40');summaryFailure=true;await live({changed:true,modules:['TIAL']});await page.getByText('Indikator pesan belum berhasil diperbarui.',{exact:true}).waitFor();assert.equal(await page.locator('.op-process-work-items').getByRole('img',{name:'1 pesan baru belum dibaca'}).count(),1);summaryFailure=false;
  await page.evaluate(id=>{localStorage.setItem('hdwork2:incoming-cursor:2:'+id,'42');window.dispatchEvent(new StorageEvent('storage',{key:'hdwork2:incoming-cursor:2:'+id,newValue:'42'}));},privateSecond);await page.waitForFunction(()=>![...document.querySelectorAll('.op-process-work-items .op-chat-unread')].length);
  await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'ESKALASI',exact:true}).click();await page.getByLabel('Pesan eskalasi (wajib)').fill('Workspace escalation');await page.getByRole('dialog').getByRole('button',{name:'Kirim Eskalasi',exact:true}).click();assert.equal(mutations.at(-1).action,'ESCALATE');await page.getByRole('dialog').waitFor({state:'hidden'});await page.getByText('Eskalasi dicatat. Order tetap PROSES CEK; balasan masuk antrean Courier.',{exact:true}).waitFor();await privateList.filter({hasText:'SC-10000001'}).getByText('ESKALASI',{exact:true}).waitFor({state:'attached'});await page.getByLabel('Balasan',{exact:true}).fill('Mock reply');await page.getByLabel('Balasan',{exact:true}).press('Enter');await page.getByText('Pesan tersimpan dalam antrean Courier.',{exact:false}).waitFor();assert.equal(chatSends.length,1);assert.equal(chatSends[0].id,id);
 const mobileViewport=page.viewportSize();await page.setViewportSize({width:1280,height:900});
 const replyBox=page.getByLabel('Balasan',{exact:true});
 assert.equal(await page.getByRole('button',{name:'Kirim balasan',exact:true}).isVisible(),false);
 assert.equal(await page.getByText('Enter untuk kirim',{exact:false}).count(),0);
 assert.ok((await right.locator('.op-work-panel-header').boundingBox()).height<=56);
 assert.ok((await originalArea.boundingBox()).height>96);
 const resize=page.getByRole('separator',{name:'Atur tinggi panel order'});
 await resize.press('Home');
 const originalBefore=(await originalArea.boundingBox()).height;
 const historyBefore=(await history.boundingBox()).height;
 const grip=await resize.boundingBox();
 await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2);
 await page.mouse.down();await page.mouse.move(grip.x+grip.width/2,grip.y+grip.height/2+72,{steps:4});await page.mouse.up();
 assert.ok((await originalArea.boundingBox()).height>=originalBefore+70);
 assert.ok((await history.boundingBox()).height<historyBefore);
 await resize.press('ArrowUp');
 assert.ok((await originalArea.boundingBox()).height<=originalBefore+58);
 await resize.press('Home');
 assert.ok((await originalArea.boundingBox()).height<=45);
 assert.ok((await history.boundingBox()).height>=96);

 await page.evaluate(()=>navigator.clipboard.writeText('Teks clipboard'));
 await replyBox.press('Control+v');
 assert.equal(await replyBox.inputValue(),'Teks clipboard');
 await replyBox.press('Shift+Enter');
 assert.equal(await replyBox.inputValue(),'Teks clipboard\n');
 assert.equal(chatSends.length,1);
 await replyBox.fill('');
 const pastePhoto=()=>replyBox.evaluate(element=>{
  const bytes=Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ioAAAAASUVORK5CYII='),character=>character.charCodeAt(0));
  const data=new DataTransfer();
  data.items.add(new File([bytes],'screenshot.png',{type:'image/png'}));
  element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));
 });
 await pastePhoto();await pastePhoto();
 const selected=page.getByRole('list',{name:'Foto terpilih'});
 await selected.getByRole('listitem').nth(1).waitFor();
 await selected.getByRole('button',{name:'Hapus screenshot.png',exact:true}).first().click();
 assert.equal(await selected.getByRole('listitem').count(),1);
 await replyBox.press('Enter');
 await selected.waitFor({state:'detached'});
 assert.equal(photoSends.length,1);assert.match(photoSends[0].photo,/^iVBOR/);
 await page.setViewportSize(mobileViewport);
 const touch=await context.newCDPSession(page);
 await touch.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
 const mobileGrip=await resize.boundingBox();
 const point={x:mobileGrip.x+mobileGrip.width/2,y:mobileGrip.y+mobileGrip.height/2};
 await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
 await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...point,y:point.y+55}]});
 await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 assert.ok((await originalArea.boundingBox()).height>=97);
 await touch.send('Emulation.setTouchEmulationEnabled',{enabled:false});
 await touch.detach();

 await replyBox.fill('Balasan HP');
 await page.getByRole('button',{name:'Kirim balasan',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.op-chat-reply textarea')?.value==='');
 assert.equal(chatSends.at(-1).body.text,'Balasan HP');
 await page.getByLabel('Balasan',{exact:true}).fill('Draft tersimpan');
  let nextDialogAccept=false;page.on('dialog',async dialog=>{await dialog[nextDialogAccept?'accept':'dismiss']();});await page.getByRole('button',{name:'Kembali ke daftar pekerjaan'}).click();assert.equal(await page.getByLabel('Balasan',{exact:true}).inputValue(),'Draft tersimpan');nextDialogAccept=true;await page.getByRole('button',{name:'Kembali ke daftar pekerjaan'}).click();await page.getByRole('heading',{name:'Pekerjaan Saya',exact:true}).waitFor();await page.getByRole('button',{name:/SC-10000005/}).click();await page.getByText('Conversation '+privateSecond,{exact:false}).first().waitFor();assert.equal(await chatHistory.locator('li').filter({hasText:'Conversation '+id}).count(),0);assert.equal(await chatHistory.getByText(originalMessage(privateSecond),{exact:true}).count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.getByRole('button',{name:'GAGAL',exact:true}).click();await page.getByLabel('Alasan kegagalan (wajib)').fill('Workspace failure mock');await page.getByRole('dialog').getByRole('button',{name:'Konfirmasi GAGAL',exact:true}).click();assert.equal(mutations.at(-1).action,'FAILED');await page.getByRole('heading',{name:'Pekerjaan Saya',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:/SC-10000005/}).count(),0);await page.getByRole('button',{name:/SC-10000001/}).click();assert.equal(await page.getByLabel('Balasan',{exact:true}).inputValue(),'Draft tersimpan');await page.getByRole('button',{name:'Tutup ruang kerja'}).click();await page.getByRole('columnheader',{name:'Identifier Order'}).waitFor();await page.setViewportSize({width:1280,height:900});
 await page.goto(base+'/orders/'+id);await page.getByRole('heading',{name:'Detail Order',exact:true}).waitFor();
 await page.getByRole('button',{name:'DONE',exact:true}).click();await page.getByLabel('Pesan DONE (opsional)',{exact:true}).fill('local draft');await page.getByRole('dialog').getByRole('button',{name:'Batal',exact:true}).click();rows[0].ownerId=3;rows[0].ownerName='Other HD';rows[0].version++;await live({changed:true,modules:['TIAL']});await page.getByRole('button',{name:'AMBIL ALIH',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'DONE',exact:true}).count(),0);assert.ok(page.url().endsWith('/orders/'+id));assert.equal(mutations.length,5);
 await page.getByRole('button',{name:'AMBIL ALIH',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Konfirmasi Ambil Alih',exact:true}).click();await page.getByRole('button',{name:'DONE',exact:true}).waitFor();await page.getByRole('button',{name:'DONE',exact:true}).click();assert.equal(await page.getByLabel('Pesan DONE (opsional)').inputValue(),'local draft');await page.getByRole('dialog').getByRole('button',{name:'Konfirmasi DONE',exact:true}).click();await page.getByRole('button',{name:'BUKA KEMBALI',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Batal',exact:true}).click();const n=mutations.length;await page.getByRole('button',{name:'BUKA KEMBALI',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'BUKA KEMBALI',exact:true}).click();await page.getByRole('button',{name:'GAGAL',exact:true}).click();await page.getByLabel('Alasan kegagalan (wajib)').fill('Reason');await page.getByRole('dialog').getByRole('button',{name:'Konfirmasi GAGAL',exact:true}).click();assert.equal(mutations.length,n+2);
 await page.goto(base+'/orders/'+dup);await page.getByRole('button',{name:'LANJUT CEK',exact:true}).click();await page.getByRole('button',{name:'DONE',exact:true}).waitFor();await page.getByRole('button',{name:'TOLAK DUPLIKAT',exact:true}).click();await page.getByRole('button',{name:'BUKA KEMBALI',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'BUKA KEMBALI',exact:true}).click();await page.getByRole('button',{name:'LANJUT CEK',exact:true}).waitFor();
 await page.goto(base+'/recap');await page.getByText('TOTAL ORDER MASUK',{exact:true}).waitFor();for(const label of ['TOTAL ORDER MASUK','BELUM PICK','PROSES CEK','DONE','GAGAL'])assert.equal(await page.getByText(label,{exact:true}).count(),1);
 await page.getByLabel('Modul rekap').selectOption('TIAL');await page.goto(base+'/work/B2C/TIAL');await page.goto(base+'/recap');assert.equal(await page.getByLabel('Modul rekap').inputValue(),'ALL');
 for(const size of [{width:1440,height:1000},{width:390,height:844}]){await page.setViewportSize(size);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);}
 await page.goto(base+'/recap');const downloadEvent=page.waitForEvent('download');await page.getByRole('button',{name:'Export Excel',exact:true}).click();const download=await downloadEvent;assert.equal(download.suggestedFilename(),'hdwork-orders.xlsx');assert.ok(download.url().endsWith('/api/operations/exports/10000009-1000-4000-8000-000000000001'));exportState='done';await page.getByText(/Selesai · 2 baris/).waitFor();
 viewer=true;await page.goto(base+'/work/B2C/TIAL');await page.getByRole('button',{name:'SELESAI',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Export Excel',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'PICK',exact:true}).count(),0);
 await page.goto(base+'/preview/login');await page.getByRole('heading',{name:'Selamat datang kembali'}).waitFor();assert.ok((await page.locator('body').innerText()).includes('DATA DEMO'));assert.deepEqual(errors,[]);
 // Exercise the new controls together with separate orders and restricted grants.
 viewer=false;
 modules=['TIAL','LOGIC_PSB'];
 await page.evaluate(()=>{localStorage.clear();});
 noteStore.clear();
 incomingSequences.clear();
 const fixtureId = (n) => '3100000'+n+'-1000-4000-8000-000000000001';
 const active = (id,age,fields={}) => ({...make(id),status:'IN_PROGRESS',ownerId:2,ownerName:'HD Test',startedAt:new Date(Date.now()-age*60_000).toISOString(),...fields});
 const longIdentifier='SC-31000003-IDENTIFIER-ORDER-SINTETIS-YANG-SANGAT-PANJANG-UNTUK-MEMERIKSA-ELLIPSIS-PADA-PANEL';
 const short=active(fixtureId(1),8), medium=active(fixtureId(2),24), long=active(fixtureId(3),75,{scIn:longIdentifier});
 const failCandidate=active(fixtureId(4),3), logic=active(fixtureId(5),18,{command:'config_psb',module:'LOGIC_PSB',purpose:'MOBAN INET NOK'});
 const logicWaiting={...make(other),module:'LOGIC_PSB',command:'config_psb',purpose:'CEK ULANG PORT'};
 const newWaiting=make(fixtureId(6)), pickCandidate=make(fixtureId(7)), queueFirst=make(fixtureId(8));
 const unrelated=make(fixtureId(9));
 rows.splice(0,rows.length,short,medium,long,failCandidate,logic,pickCandidate,queueFirst,make(second),
  {...unrelated,module:'REQ',command:'req'},
  {...make(dup),module:'LOGIC_MO',command:'mo'},
  logicWaiting);
 await page.setViewportSize({width:1440,height:1000});
 await page.goto(base+'/work/B2C/TIAL');
 const orderTabs = page.getByRole('navigation',{name:'Status pekerjaan'});
 const incomingTab = orderTabs.getByRole('button',{name:/^ORDER MASUK/});
 const orderIndicator = count => page.getByRole('button',{name:`Order Masuk, ${count} menunggu PICK`,exact:true});
 const waitCount = async count => {
  await orderIndicator(count).waitFor();
  await incomingTab.getByText(String(count),{exact:true}).waitFor();
 };
 await waitCount(3);
 await page.getByRole('button',{name:'Berikutnya',exact:true}).click();
 await page.getByRole('link',{name:'SC-10000003',exact:true}).waitFor();
 await waitCount(3);
 assert.equal(await page.getByRole('button',{name:'PICK',exact:true}).count(),1);
 await page.getByRole('button',{name:'Sebelumnya',exact:true}).click();
 const rowFor = order => page.getByRole('link',{name:order.scIn,exact:true}).locator('xpath=ancestor::tr');
 await rowFor(pickCandidate).getByRole('button',{name:'PICK',exact:true}).waitFor();
 await capture('01-order-masuk-terang');
 rows.push(newWaiting);
 await live({arrival:true,arrivalModules:{TIAL:1},arrivalCount:1,modules:['TIAL']});
 await waitCount(4);
 assert.equal(await page.getByRole('button',{name:'Tutup notifikasi',exact:true}).count(),0);
 await rowFor(pickCandidate).getByRole('button',{name:'PICK',exact:true}).click();
 await waitCount(3);
 await orderTabs.getByRole('button',{name:'PROSES CEK',exact:true}).click();
 await rowFor(short).locator('[data-tone="short"]').waitFor();
 await rowFor(medium).locator('[data-tone="medium"]').waitFor();
 await rowFor(long).locator('[data-tone="long"]').waitFor();
 assert.equal(await page.getByRole('columnheader').last().innerText(),'Aksi');
 const conversationFor = async order => {
  await rowFor(order).getByRole('button',{name:'Buka percakapan '+order.scIn,exact:true}).click();
  await openedConversation.getByRole('region',{name:'Riwayat percakapan'}).waitFor();
  return openedConversation;
 };
 const holdDraft = async (order, text) => {
  let release;
  holdNote = new Promise(resolve => { release = resolve; });
  const started = page.waitForRequest(r => r.url().endsWith('/hd-note') && r.postDataJSON().text === text);
  await rowFor(order).getByRole('textbox',{name:'Catatan'}).fill(text);
  await started;
  return release;
 };
 const assertActionWaits = async (button, release) => {
  const before = mutations.length;
  try {
   await button.click();
   assert.equal(await actionDialog.locator('button[type="submit"]').isDisabled(),true);
   await assert.rejects(page.waitForRequest(r => r.url().endsWith('/actions'), {timeout:250}), {name:'TimeoutError'});
   assert.equal(mutations.length,before);
  } finally { release(); }
 };
 const releaseEscalationNote = await holdDraft(short,'Catatan sebelum eskalasi');
 const panelActions = await conversationFor(short);
 assert.ok(await panelActions.getByRole('region',{name:'Riwayat percakapan'}).evaluate(node=>node===document.activeElement));
 for(const name of ['DONE','ESKALASI','GAGAL']) await panelActions.getByRole('button',{name,exact:true}).waitFor();
 await panelActions.getByRole('button',{name:'Order berikutnya'}).click();
 await panelActions.getByRole('heading',{name:medium.scIn,exact:true}).waitFor();
 await panelActions.getByRole('button',{name:'Order sebelumnya'}).click();
 await panelActions.getByRole('heading',{name:short.scIn,exact:true}).waitFor();
 await capture('bima-panel-percakapan');
 await panelActions.getByRole('button',{name:'ESKALASI',exact:true}).click();
 const confirmDialog = actionDialog;
 const escalationButton = confirmDialog.getByRole('button',{name:'Kirim Eskalasi'});
 assert.equal(await escalationButton.isDisabled(),true);
 await confirmDialog.getByLabel('Pesan eskalasi (wajib)').fill('Perlu pemeriksaan lanjutan');
 await assertActionWaits(escalationButton, releaseEscalationNote);
 await rowFor(short).getByText('ESKALASI',{exact:true}).waitFor();
 assert.equal(mutations.at(-1).action,'ESCALATE');
 assert.equal(short.status,'IN_PROGRESS');
 assert.equal(noteStore.get(short.id),'Catatan sebelum eskalasi');
 await panelActions.getByRole('button',{name:'Tutup panel order'}).click();

 const releaseDoneNote = await holdDraft(pickCandidate,'Catatan sebelum DONE');
 await conversationFor(pickCandidate);
 await panelActions.getByRole('button',{name:'DONE',exact:true}).click();
 await confirmDialog.getByLabel('Pesan DONE (opsional)').fill('Pemeriksaan selesai');
 const doneBefore = mutations.length;
 await assertActionWaits(confirmDialog.getByRole('button',{name:'Konfirmasi DONE'}), releaseDoneNote);
 await rowFor(pickCandidate).waitFor({state:'detached'});
 assert.equal(mutations.length,doneBefore+1);
 assert.equal(mutations.at(-1).confirm,true);
 assert.equal(pickCandidate.status,'DONE');
 assert.equal(noteStore.get(pickCandidate.id),'Catatan sebelum DONE');
 await panelActions.getByRole('button',{name:'Tutup panel order'}).click();

 const failureNote = rowFor(failCandidate).getByRole('textbox',{name:'Catatan'});
 noteFailure=true;
 await failureNote.fill('Catatan sebelum gagal');
 await rowFor(failCandidate).getByText('Synthetic note save failed',{exact:false}).waitFor();
 await conversationFor(failCandidate);
 await panelActions.getByRole('button',{name:'GAGAL',exact:true}).click();
 const failureButton = confirmDialog.getByRole('button',{name:'Konfirmasi GAGAL'});
 assert.equal(await failureButton.isDisabled(),true);
 await confirmDialog.getByLabel('Alasan kegagalan (wajib)').fill('Data fixture belum lengkap');
 const beforeFailure = mutations.length;
 await failureButton.click();
 await confirmDialog.getByText(/Catatan HD belum tersimpan/).waitFor();
 assert.equal(mutations.length,beforeFailure);
 assert.equal(await failureNote.inputValue(),'Catatan sebelum gagal');
 noteFailure=false;
 let releaseFailureNote;
 holdNote=new Promise(resolve=>{releaseFailureNote=resolve;});
 await assertActionWaits(failureButton, releaseFailureNote);
 await rowFor(failCandidate).waitFor({state:'detached'});
 assert.equal(failCandidate.status,'FAILED');
 assert.equal(noteStore.get(failCandidate.id),'Catatan sebelum gagal');
 await panelActions.getByRole('button',{name:'Tutup panel order'}).click();

 await page.waitForFunction(id=>localStorage.getItem('hdwork2:incoming-cursor:2:'+id)==='40',medium.id);
 incomingSequences.set(medium.id,['43','48']);
 await live({changed:true,modules:['TIAL']});
 const unreadAction=rowFor(medium).getByRole('button',{name:`Buka percakapan ${medium.scIn} · 2 pesan belum dibaca`,exact:true});
 await unreadAction.waitFor();
 await capture('bima-aksi-unread');
 await unreadAction.click();
 const chatHistoryInPanel=panelActions.getByLabel('Pesan percakapan');
 await chatHistoryInPanel.getByText('Latest incoming '+medium.id,{exact:true}).scrollIntoViewIfNeeded();
 await chatHistoryInPanel.getByText('Earlier incoming '+medium.id,{exact:true}).scrollIntoViewIfNeeded();
 await unreadAction.waitFor({state:'hidden'});
 const conversationViewport=page.viewportSize();
 await page.setViewportSize({width:390,height:760});
 assert.ok(await panelActions.getByLabel('Balasan',{exact:true}).isVisible());
 assert.ok(await panelActions.getByLabel('Pilih foto',{exact:true}).isEnabled());
 const footer=await panelActions.getByRole('button',{name:'DONE',exact:true}).boundingBox();
 assert.ok(footer.height>0&&footer.y+footer.height<=760);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await capture('bima-panel-percakapan-mobile');
 await panelActions.getByRole('button',{name:'Tutup panel order'}).click();
 await page.setViewportSize(conversationViewport);

 await rowFor(short).getByRole('link',{name:short.scIn,exact:true}).click();
 await page.getByRole('heading',{name:'Detail Pekerjaan',exact:true}).waitFor();
 await orderIndicator(3).waitFor();
 await page.waitForFunction(id=>localStorage.getItem('hdwork2:incoming-cursor:2:'+id)==='48',medium.id);
 incomingSequences.set(medium.id,['53','58']);
 await live({changed:true,modules:['TIAL']});
 const privateWork=page.getByRole('complementary',{name:'Pekerjaan Saya'});
 const mediumWork=privateWork.getByRole('button',{name:new RegExp(medium.scIn)});
 await mediumWork.getByRole('img',{name:'2 pesan baru belum dibaca'}).waitFor();
 assert.equal(await orderTabs.count(),0);
 const privateFlags=privateWork.getByRole('button',{name:new RegExp(short.scIn)});
 assert.ok(await privateFlags.evaluate(node=>{
  const duration=node.querySelector('.op-duration'),escalated=node.querySelector('.op-escalation-badge');
  return duration.previousElementSibling===escalated&&escalated.getBoundingClientRect().right<=duration.getBoundingClientRect().left;
 }));
 const splitter=page.getByRole('separator',{name:'Atur lebar Pekerjaan Saya'});
 const initialWidth=(await privateWork.boundingBox()).width;
 const horizontalGrip=await splitter.boundingBox();
 await page.mouse.move(horizontalGrip.x+horizontalGrip.width/2,horizontalGrip.y+horizontalGrip.height/2);
 await page.mouse.down();
 await page.mouse.move(horizontalGrip.x+105,horizontalGrip.y+horizontalGrip.height/2,{steps:8});
 await page.mouse.up();
 assert.ok((await privateWork.boundingBox()).width>initialWidth+80);
 await splitter.press('End');
 assert.equal(await splitter.getAttribute('aria-valuenow'),'42');
 await splitter.press('Home');
 assert.equal(await splitter.getAttribute('aria-valuenow'),'24');
 await splitter.press('ArrowRight');
 assert.equal(await splitter.getAttribute('aria-valuenow'),'26');
 for(let step=0;step<6;step++) await splitter.press('ArrowRight');
 assert.equal(await splitter.getAttribute('aria-valuenow'),'38');
 const longLabel=privateWork.getByText(longIdentifier,{exact:true});
 assert.equal(await longLabel.getAttribute('title'),longIdentifier);
 assert.ok(await longLabel.evaluate(node=>{
  const style=getComputedStyle(node);
  return style.textOverflow==='ellipsis'&&style.whiteSpace==='nowrap'&&node.scrollWidth>node.clientWidth;
 }));
 const compactNote=page.getByRole('textbox',{name:'Catatan',exact:true});
 assert.equal(await compactNote.inputValue(),'Catatan sebelum eskalasi');
 assert.ok(await compactNote.evaluate(node=>node.rows===1&&node.offsetHeight===30&&getComputedStyle(node).resize==='none'));
 await capture('03-detail-catatan-dan-panel-resize');
 await page.getByRole('button',{name:'Gunakan mode malam'}).click();
 await mediumWork.getByRole('img',{name:'2 pesan baru belum dibaca'}).waitFor();
 assert.ok(await privateWork.locator('.op-duration').first().evaluate(node=>getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)'));
 await capture('04-identifier-dan-highlight-gelap');
 await page.setViewportSize({width:390,height:844});
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.equal(await splitter.isVisible(),false);
 await capture('05-detail-mobile');
 await page.setViewportSize({width:360,height:495});
 const narrowContent=page.locator('.op-process-detail .op-work-panel-content');
 assert.ok(await narrowContent.evaluate(node=>node.scrollWidth<=node.clientWidth));
 await compactNote.scrollIntoViewIfNeeded();
 await page.getByLabel('Balasan',{exact:true}).scrollIntoViewIfNeeded();
 const narrowActions=page.getByRole('region',{name:'Tindakan pekerjaan'});
 assert.ok((await narrowActions.boundingBox()).y+(await narrowActions.boundingBox()).height<=495);
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('button',{name:'Kembali ke daftar pekerjaan',exact:true}).click();
 await mediumWork.getByRole('img',{name:'2 pesan baru belum dibaca'}).waitFor();
 await capture('06-pekerjaan-saya-mobile');
 await mediumWork.click();
 const chat = page.getByLabel('Pesan percakapan');
 await chat.getByText('Latest incoming '+medium.id,{exact:true}).scrollIntoViewIfNeeded();
 await chat.getByText('Earlier incoming '+medium.id,{exact:true}).scrollIntoViewIfNeeded();
 await page.waitForFunction(id=>localStorage.getItem('hdwork2:incoming-cursor:2:'+id)==='58',medium.id);
 await page.getByRole('button',{name:'Kembali ke daftar pekerjaan',exact:true}).click();
 assert.equal(await mediumWork.getByRole('img').count(),0);

 // Declining navigation keeps the active detail. Accepting restores both drafts when reopened.
 await privateFlags.click();
 const note=page.getByRole('textbox',{name:'Catatan'});
 const reply=page.getByLabel('Balasan',{exact:true});
 noteFailure=true;
 await note.fill('Catatan lokal dipertahankan');
 await page.getByText('Synthetic note save failed',{exact:false}).waitFor();
 await reply.fill('Balasan ini tetap menjadi draf');
 nextDialogAccept=false;
 await orderIndicator(3).click();
 assert.equal(await reply.inputValue(),'Balasan ini tetap menjadi draf');
 nextDialogAccept=true;
 const beforeNavigation=[mutations.length,chatSends.length];
 await orderIndicator(3).click();
 await waitCount(3);
 assert.equal(await incomingTab.getAttribute('aria-pressed'),'true');
 assert.deepEqual([mutations.length,chatSends.length],beforeNavigation);
 await orderTabs.getByRole('button',{name:'PROSES CEK',exact:true}).click();
 await rowFor(short).getByRole('link',{name:short.scIn,exact:true}).click();
 await page.getByText('Synthetic note save failed',{exact:false}).waitFor();
 assert.equal(await note.inputValue(),'Catatan lokal dipertahankan');
 await reply.waitFor();
 assert.equal(await reply.inputValue(),'Balasan ini tetap menjadi draf');
 noteFailure=false;
 let releaseNote;
 holdNote=new Promise(resolve=>{releaseNote=resolve;});
 const firstEdit=page.waitForRequest(request=>request.url().endsWith('/hd-note')&&request.postDataJSON().text==='Catatan pertama');
 await note.fill('Catatan pertama');
 await firstEdit;
 const edited=page.waitForResponse(response=>response.ok()&&response.url().endsWith('/hd-note')&&
  response.request().postDataJSON().text==='Catatan tersimpan setelah edit');
 try {
  await note.fill('Catatan tersimpan setelah edit');
  await live({changed:true,modules:['TIAL']});
  assert.equal(await note.inputValue(),'Catatan tersimpan setelah edit');
 } finally { releaseNote(); }
 await edited;
 assert.equal(await note.inputValue(),'Catatan tersimpan setelah edit');
 const cleared=page.waitForResponse(r=>r.ok()&&r.url().endsWith('/hd-note'));
 await note.fill('');
 await cleared;
 assert.equal(noteStore.get(short.id),'');
 assert.equal(await note.getAttribute('placeholder'),'CATATAN');

 await page.goto(base+'/orders/'+logic.id);
 await page.getByRole('heading',{name:'Detail Order',exact:true}).waitFor();
 await orderIndicator(1).waitFor();
 assert.ok(await page.getByRole('navigation',{name:'Breadcrumb'}).isVisible());
 await orderIndicator(1).click();
 await page.waitForURL('**/work/B2C/LOGIC');
 await waitCount(1);
 await page.getByRole('button',{name:'PICK',exact:true}).click();
 await incomingTab.getByText('1',{exact:true}).waitFor({state:'detached'});
 await orderIndicator(1).waitFor({state:'detached'});
 await page.setViewportSize({width:1440,height:1000});
 await page.getByRole('button',{name:'Gunakan mode pagi'}).click();
 const oldNote='Catatan lama: periksa port\nLanjutkan verifikasi di perangkat';
 noteStore.set(logic.id,oldNote);
 await orderTabs.getByRole('button',{name:'PROSES CEK',exact:true}).click();
 const logicRow=rowFor(logic);
 const purposeCell=logicRow.getByRole('cell',{name:'MOBAN INET NOK',exact:true});
 await purposeCell.waitFor();
 assert.equal(await purposeCell.evaluate(node=>node.cellIndex),1);
 assert.deepEqual(await page.getByRole('columnheader').allTextContents(),['Identifier Order','Keterangan','Kategori','Durasi','Catatan','Aksi']);
 const layout=await logicRow.evaluate(row=>Array.from(row.cells).map((cell,i)=>{
  const heading=row.closest('table').tHead.rows[0].cells[i];
  const start=node=>node.getBoundingClientRect().left+parseFloat(getComputedStyle(node).paddingLeft);
  return Math.abs(start(cell)-start(heading))<1&&getComputedStyle(cell).verticalAlign==='middle';
 }));
 assert.ok(layout.every(Boolean));
 const unopenedLogic=rowFor(logicWaiting);
 await unopenedLogic.getByText('ORDER BARU',{exact:true}).waitFor();
 const tableField=logicRow.getByRole('textbox',{name:'Catatan',exact:true});
 await tableField.and(page.locator(':read-write')).waitFor();
 assert.equal(await tableField.inputValue(),oldNote);
 assert.ok(await tableField.evaluate(node=>{
  const style=getComputedStyle(node);
  return node.rows===1&&node.offsetHeight===30&&style.resize==='none'&&parseFloat(style.lineHeight)===node.clientHeight;
 }));
 assert.ok(await unopenedLogic.evaluate(row=>{
  const swatch=document.createElement('span');
  swatch.style.backgroundColor='color-mix(in srgb,var(--primary) 4.5%,var(--card))';
  row.cells[0].append(swatch);
  const style=getComputedStyle(row);
  const matches=style.backgroundColor===getComputedStyle(swatch).backgroundColor;
  swatch.remove();
  return matches&&style.boxShadow!=='none'&&row.dataset.unopened==='true';
 }));
 await capture('01-proses-cek-keterangan-terang');
 const saveMultiline=page.waitForResponse(r=>r.ok()&&r.url().endsWith('/hd-note'));
 await tableField.fill(oldNote+' hari ini');
 await tableField.press('Enter');
 await saveMultiline;
 assert.equal(noteStore.get(logic.id),oldNote+' hari ini');
 assert.deepEqual(errors,[]);
 console.log('PASS: B2C compact table, legacy multiline notes, desktop splitter, accessible scroll areas, queue badges, autosave, quick actions, unread counts, duration accents, screenshot layouts, and Batch 3 notes save/retry/isolation, incoming baseline/badge/stable sorting/failed refresh/storage sync, pagination/live arrival, pick/takeover/old-owner controls, local drafts/no auto-submit, done/failure/reopen confirmation, duplicate decisions, six-metric recap/default filters, desktop/mobile, SHOW_ONLY, Preview.');
 }finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
