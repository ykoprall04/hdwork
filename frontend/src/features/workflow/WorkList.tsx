import {BimaConnection,BimaValue} from './BimaCell';
import {useEffect,useId,useRef,useState, type CSSProperties,type MouseEvent} from 'react';
import WorkPaneSplitter from './WorkPaneSplitter';
import OrderWorkPanel from './OrderWorkPanel';
import {Link,useLocation} from 'react-router-dom';
import {useAuth} from '@/contexts/AuthContext';
import {Button} from '@/components/ui/button';
import WorkStatusBadge from './WorkStatusBadge';
import { Check, Copy, Ellipsis, MessageSquare, Search, SlidersHorizontal } from 'lucide-react';
import {Section,Empty} from '../operations/components';
import {jakartaToday} from '../tial/query';
import {useWorkData,useServerClock,useMyActiveWork} from './hooks';
import {labels,minutesSince,ownsActiveOrder,type WorkList as Data} from './model';
import Actions from './Actions';
import People from './People';
import ExportButton from './ExportButton';
import OrderNotifications from './OrderNotifications';
import {FeedbackStatus,WorkTimer} from './OperationalStatus';
import {confirmChatNavigation} from './unsent-chat';
import {useIncoming} from './use-incoming';
import {sortUnread} from './incoming-cursor';
import {isUnopenedOrder, orderOpenedEvent} from './order-opened';
import {useWaitingOrders} from './WaitingOrders';
import {HdNoteField,type HdNoteData} from './HdNote';
const field='mt-1 block w-full rounded-lg border bg-background p-2 text-sm';
const selectableWorkText=(target:EventTarget)=>target instanceof Element?target.closest('[data-selectable-work-text]'):null;
export default function WorkList(){
 const [workListWidth,setWorkListWidth]=useState(30);
 const workListId=useId();
 const privateClick=useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
 const [copyFeedback,setCopyFeedback]=useState<{id:string;copied:boolean}|null>(null);
 const [selectedOrder,setSelectedOrder]=useState<string|null>(null),[inlineWorkspace,setInlineWorkspace]=useState(false),[workspaceOpen,setWorkspaceOpen]=useState(false),[mySearch,setMySearch]=useState('');
 const [focusConversation,setFocusConversation]=useState(false);
 const {user}=useAuth();const location=useLocation();const workspace=location.pathname.split('/')[2]||'B2C';const area=workspace==='B2C'?(location.pathname.includes('LOGIC')?'LOGIC':'TIAL'):workspace;
 const {count:waitingCount}=useWaitingOrders();
 const compactWorkflow = area === 'TIAL' || area === 'LOGIC';
 const [tab,setTab]=useState('incoming'),[command,setCommand]=useState(''),[mine,setMine]=useState(true),[from,setFrom]=useState(''),[to,setTo]=useState(''),[hd,setHd]=useState(''),[status,setStatus]=useState(''),[search,setSearch]=useState(''),[page,setPage]=useState(1);
 const [debouncedSearch,setDebouncedSearch]=useState('');useEffect(()=>{if(search===debouncedSearch)return;const timer=setTimeout(()=>{setDebouncedSearch(search);setPage(1);},350);return()=>clearTimeout(timer);},[search,debouncedSearch]);
 useEffect(()=>{
  if(!location.state?.showIncoming)return;
  setTab('incoming');setSelectedOrder(null);setWorkspaceOpen(false);setInlineWorkspace(false);
  setCommand('');setMine(true);setFrom('');setTo('');setHd('');setStatus('');setSearch('');setDebouncedSearch('');setPage(1);
 },[location.key,location.state]);
 const incomingLayout=compactWorkflow&&tab==='incoming';
 const query={area,command,tab,mine:String(mine),from,to,hd,status,q:debouncedSearch.trim(),page:String(page)};const validDate=(!from&&!to)||(Boolean(from&&to)&&from<=to);
 const path='/orders?'+new URLSearchParams({...query,...(!validDate?{from:'',to:''}:{})});
 const {data,loading,error,arrival,refresh}=useWorkData<Data>(path,{area,page,oldestFirst:incomingLayout});const mineWork=useMyActiveWork(area,tab==='process'&&workspaceOpen&&inlineWorkspace);const now=useServerClock(data?.serverNow);
 const processWorkspaceVisible=tab==='process'&&workspaceOpen&&inlineWorkspace;
 useEffect(()=>()=>clearTimeout(privateClick.current),[processWorkspaceVisible]);
 const chatEnabled=import.meta.env.VITE_HDWORK2_LIVE_CHAT==='true'&&user?.username!=='trial_yanto';
 const conversationActions=chatEnabled&&['HD','ADMIN','SUPER_ADMIN'].includes(user?.role??'');
 const incoming=useIncoming(String(user?.id),area,chatEnabled&&tab==='process',compactWorkflow);
 const processLayout=compactWorkflow&&tab==='process';
 const refreshBima=processLayout&&area==='TIAL'&&data?.capabilities?.bima===true;
 const showBima=refreshBima&&(!command||command==='order');
 const bimaStatus=processLayout&&area==='TIAL'?data?.bimaStatus:undefined;
 useEffect(()=>{
  if(!refreshBima)return;
  const timer=setInterval(()=>{if(!document.hidden)void refresh();},30_000);
  return ()=>clearInterval(timer);
 },[refreshBima,refresh]);
 const noteColumn=processLayout?'Catatan':'CATATAN HD';
 const columns=processLayout?['Identifier Order','Keterangan',...(showBima?['BIMA']:[]),'Kategori','Durasi']
  :tab==='process'?(mine?['Identifier Order','Kategori','Durasi']:['Identifier Order','Kategori','Petugas','Durasi','Aksi'])
  :['Identifier order','Kategori','Status','Petugas','Waktu masuk',incomingLayout?'Aksi':'Pengerjaan'];
 const [,setOpenedRevision]=useState(0);
 useEffect(()=>{
  const update=()=>setOpenedRevision(value=>value+1);
  const onStorage=(event:StorageEvent)=>{if(event.key?.startsWith(orderOpenedEvent+':'))update();};
  window.addEventListener(orderOpenedEvent,update);window.addEventListener('storage',onStorage);
  return ()=>{window.removeEventListener(orderOpenedEvent,update);window.removeEventListener('storage',onStorage);};
 },[]);
 const tableOrders=tab==='process'&&!processLayout?sortUnread(data?.data||[],incoming.isUnread):data?.data||[];
 const canReadNotes=!incomingLayout&&user?.role==='HD'&&user.username!=='trial_yanto';
 const noteIds=(data?.data||[]).map(order=>order.id).join(',');
 const tableNotes=useWorkData<{data:HdNoteData[]}>('/order-notes?ids='+encodeURIComponent(noteIds),{area,enabled:Boolean(noteIds)&&canReadNotes});
 const notesById=new Map(tableNotes.data?.data.map(note=>[note.id,note]));
 const mySearchTerms=mySearch.toLowerCase().split(/[\s/]+/).filter(Boolean);
 const privateOrders=(processLayout?mineWork.data:sortUnread(mineWork.data||[],incoming.isUnread)).filter(order=>{
  const searchable=[order.scIn,order.inet,order.inetMasked,order.snOnt,order.module,order.command].join(' ').toLowerCase();
  return mySearchTerms.every(term=>searchable.includes(term));
 });
 useEffect(()=>{if(inlineWorkspace&&selectedOrder&&mineWork.loaded&&!mineWork.data.some(order=>order.id===selectedOrder)){setSelectedOrder(null);}},[inlineWorkspace,selectedOrder,mineWork.loaded,mineWork.data]);
 async function copyIdentifier(id:string,value:string){
  try{
   await navigator.clipboard.writeText(value);
   setCopyFeedback({id,copied:true});
  }catch{
   setCopyFeedback({id,copied:false});
  }
 }
 function openOrder(event:MouseEvent<HTMLAnchorElement>,id:string){
  if(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();setFocusConversation(false);const row=data?.data.find(order=>order.id===id);setSelectedOrder(id);setInlineWorkspace(tab==='process'&&String(row?.ownerId)===String(user?.id));setWorkspaceOpen(true);
 }
 function openConversation(id:string){
  if(selectedOrder&&selectedOrder!==id&&!confirmChatNavigation())return;
  setSelectedOrder(id);setInlineWorkspace(false);setFocusConversation(true);setWorkspaceOpen(true);
 }
 function closePanel(){
  const id=selectedOrder;
  setSelectedOrder(null);setWorkspaceOpen(false);setInlineWorkspace(false);
  requestAnimationFrame(()=>{
   const attribute=focusConversation?'data-conversation-order':'data-order-id';
   const target=id?document.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(id)}"]`):null;
   (target||document.getElementById('operational-main'))?.focus();
  });
 }
 function selectPrivate(id:string){clearTimeout(privateClick.current);if(!confirmChatNavigation())return;setSelectedOrder(id);setInlineWorkspace(true);setWorkspaceOpen(true);}
 function clickPrivateCard(event:MouseEvent<HTMLButtonElement>,id:string){
  clearTimeout(privateClick.current);
  if(!processLayout||event.detail===0){
   selectPrivate(id);
   return;
  }
  const card=event.currentTarget;
  const hasSelection=()=>{
   const selection=window.getSelection();
   return !!selection?.rangeCount&&!selection.isCollapsed&&selection.getRangeAt(0).intersectsNode(card);
  };
  if(event.detail>1||hasSelection())return;
  if((event.nativeEvent as PointerEvent).pointerType==='touch'||!selectableWorkText(event.target)){selectPrivate(id);return;}
  // Give a second click time to select text before opening a different order.
  privateClick.current=setTimeout(()=>{
   if(card.isConnected&&!hasSelection())selectPrivate(id);
  },500);
 }
 function commandBadge(command:string){
  const value=command.toLowerCase();
  return <span data-command={value} className="op-incoming-command">/{value==='order'?'ORDER':value}</span>;
 }
 function processFlags(order:typeof tableOrders[number]){
  return <>{processLayout&&isUnopenedOrder(order,user?.id)&&<span className="op-order-new-badge">ORDER BARU</span>}
   {!(processLayout&&conversationActions)&&incoming.isUnread(order.id)&&<span className="rounded bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900">PESAN BARU</span>}
   {processLayout&&order.escalated&&<span className="op-escalation-badge">ESKALASI</span>}</>;
 }
 function change(fn:()=>void){setPage(1);fn();}
 return <>
 {!processWorkspaceVisible&&<>
 <nav aria-label="Status pekerjaan" className="op-work-tabs">{[['incoming','ORDER MASUK'],['duplicates','DUPLIKAT MENUNGGU'],['process','PROSES CEK'],['finished','SELESAI']].map(([v,label])=><Button key={v} aria-pressed={tab===v} variant={tab===v?'default':'ghost'} onClick={()=>change(()=>{setTab(v);setSelectedOrder(null);setWorkspaceOpen(false);setInlineWorkspace(false);setHd('');setMine(true);setFrom(v==='finished'?jakartaToday():'');setTo(v==='finished'?jakartaToday():'');setStatus('');})}>{label}{compactWorkflow&&v==='incoming'&&waitingCount>0&&<span className="op-alert-count" aria-label={`${waitingCount} menunggu PICK`}>{waitingCount}</span>}</Button>)}</nav>
 <section aria-label="Filter pekerjaan" className="op-filter-bar">
 <label className="op-search"><Search aria-hidden="true"/><span className="sr-only">Cari SC/IN, INET/TELP atau STO</span><input aria-label="Pencarian pekerjaan" placeholder="Cari SC/IN, INET/TELP atau STO…" maxLength={100} value={search} onChange={e=>setSearch(e.target.value)}/></label>
 <details className="op-advanced-filters"><summary><SlidersHorizontal aria-hidden="true"/>Filter lanjutan{Boolean(command||(tab==='process'?!mine:from||to||hd||status))&&<span className="op-filter-indicator">Aktif</span>}</summary><div className="op-filter-fields">

 {['TIAL','LOGIC'].includes(area)&&<label className="text-xs">Jenis perintah<select aria-label="Jenis perintah" className={field} value={command} onChange={e=>change(()=>setCommand(e.target.value))}><option value="">SEMUA</option>{(area==='TIAL'?[['order','TIAL'],['req','REQ']]:[['config_psb','LOGIC_PSB'],['mo','LOGIC_MO']]).filter(([,m])=>user?.modules?.includes(m)).map(([c])=><option key={c} value={c}>/{c==='mo'?'MO':c}</option>)}</select></label>}
 {tab!=='process'&&<><label className="text-xs">Tanggal order mulai WIB<input aria-label="Tanggal mulai" type="date" className={field} value={from} onChange={e=>change(()=>setFrom(e.target.value))}/></label><label className="text-xs">Sampai WIB<input aria-label="Tanggal akhir" type="date" className={field} value={to} onChange={e=>change(()=>setTo(e.target.value))}/></label></>}
 {tab==='process'&&<label className="text-xs">Cakupan<select className={field} aria-label="Cakupan proses" value={String(mine)} onChange={e=>change(()=>{setMine(e.target.value==='true');setHd('');})}><option value="true">ORDER SAYA</option><option value="false">SEMUA ORDER</option></select></label>}
 {tab==='finished'&&<People value={hd} onChange={v=>change(()=>{setHd(v);if(v)setMine(false);})}/>}
 {tab==='finished'&&<><label className="text-xs">Status selesai<select aria-label="Status selesai" className={field} value={status} onChange={e=>change(()=>setStatus(e.target.value))}><option value="">SEMUA</option>{['DONE','FAILED','DUPLICATE'].map(s=><option key={s} value={s}>{labels[s]}</option>)}</select></label></>}
 {tab!=='process'&&<Button variant="ghost" onClick={()=>change(()=>{setFrom('');setTo('');setCommand('');setSearch('');setHd('');setStatus('');setMine(true);})}>Semua tanggal / reset filter</Button>}
 </div></details>
 {tab!=='process'&&(from||to)&&<p className="w-full text-xs text-muted-foreground">Tanggal order: {from||'…'} — {to||'…'} WIB</p>}
 </section>
 {!validDate&&<p role="alert">Isi rentang tanggal lengkap dan benar. Filter belum diterapkan.</p>}
 {arrival&&page>1&&<Button variant="outline" onClick={()=>setPage(1)}>Ada order baru</Button>}
 {!compactWorkflow&&user?.role!=='SHOW_ONLY'&&validDate&&search===debouncedSearch&&<ExportButton key={user?.id} query={query}/>}
 </>}
 {tab==='process'&&incoming.error&&<p role="status" className="text-xs">Indikator pesan belum berhasil diperbarui.</p>}
 {incoming.storageWarning&&<p role="status" className="text-xs">Status baca hanya tersimpan selama sesi ini karena penyimpanan browser tidak tersedia.</p>}
 <Section title={tab==='incoming'?'ORDER MASUK':tab==='duplicates'?'DUPLIKAT MENUNGGU':tab==='process'?'PROSES CEK':'SELESAI'} description={bimaStatus?<BimaConnection status={bimaStatus} now={now}/>:'Data diperbarui otomatis · sesuai filter dan akses modul Anda.'} hideHeader={processWorkspaceVisible} className={processWorkspaceVisible?'op-process-workspace-card':''} contentClassName={processWorkspaceVisible?'op-process-workspace-card-content':''}>
 {processWorkspaceVisible?<div className="op-process-workspace" data-selected={Boolean(selectedOrder)} data-resizable={processLayout||undefined}
  style={processLayout?{'--op-work-list-width': workListWidth+'%'} as CSSProperties:undefined}>
  <aside id={workListId} className="op-process-work-list" aria-label="Pekerjaan Saya"><header className="flex items-center justify-between gap-2"><div><h2 className="font-semibold">Pekerjaan Saya</h2><p className="text-xs text-muted-foreground">Order aktif milik Anda</p></div><Button variant="ghost" size="sm" onClick={closePanel}>Kembali ke tabel</Button></header><input aria-label="Cari pekerjaan saya" className="w-full rounded-lg border bg-background p-2 text-sm" placeholder="Cari order, INET, atau SN…" value={mySearch} onChange={event=>setMySearch(event.target.value)}/>
   {mineWork.loading&&!mineWork.data.length&&<p role="status" className="text-xs">Memuat pekerjaan…</p>}{mineWork.error&&<p role="alert" className="text-xs">{mineWork.error}<Button variant="outline" onClick={()=>void mineWork.refresh()}>Coba lagi</Button></p>}
   <ul className="op-process-work-items">{privateOrders.map(order=>{
    const inet=order.inet??order.inetMasked;
    const identifier=order.scIn||order.inetMasked||'Order /'+order.command;
    const unreadCount=processLayout?incoming.unreadCount(order.id):0;
    return <li key={order.id}><button type="button" data-unopened={processLayout&&isUnopenedOrder(order,user?.id)||undefined} data-selected={selectedOrder===order.id} aria-current={selectedOrder===order.id?'true':undefined}
      onPointerDown={processLayout?()=>clearTimeout(privateClick.current):undefined}
      onClick={event=>clickPrivateCard(event,order.id)}
      onDoubleClick={processLayout?event=>{
       const text=selectableWorkText(event.target);
       if(text)window.getSelection()?.selectAllChildren(text);
      }:undefined}>
     <span className="flex items-start gap-1.5">
      <span className={processLayout?"min-w-0 flex-1 truncate font-medium":"min-w-0 flex-1 break-all font-medium"} data-selectable-work-text={processLayout||undefined} title={processLayout?identifier:undefined}>{identifier}</span>
      {processLayout&&isUnopenedOrder(order,user?.id)&&<span className="op-order-new-badge shrink-0">ORDER BARU</span>}
      {unreadCount>0&&<span className="op-chat-unread" role="img" aria-label={`${unreadCount} pesan baru belum dibaca`}><MessageSquare aria-hidden="true"/><span className="op-alert-count" aria-hidden="true">{unreadCount}</span></span>}
     </span>
     <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {processLayout?commandBadge(order.command):`${order.module} /${order.command}`}
      <span className={processLayout?'ml-auto flex shrink-0 items-center gap-1.5 tabular-nums':undefined}>
       {processLayout&&order.escalated&&<span className="op-escalation-badge">ESKALASI</span>}
       <WorkTimer order={order} now={now} accent={processLayout}/>
      </span>
      {!processLayout&&processFlags(order)}
     </span>
     {processLayout&&<>
      {(inet||order.snOnt)&&<span className="mt-1 flex flex-wrap gap-x-2 gap-y-1 break-all text-xs text-muted-foreground">
       {inet&&<span>INET <span data-selectable-work-text>{inet}</span></span>}
       {order.snOnt&&<span>SN <span data-selectable-work-text>{order.snOnt}</span></span>}
      </span>}
     </>}
    </button></li>;
   })}</ul>
   {!mineWork.loading&&!mineWork.error&&!privateOrders.length&&<Empty text={mySearch?'Tidak ada order yang cocok.':'Tidak ada pekerjaan aktif.'}/>}
  </aside>
  {processLayout&&<WorkPaneSplitter width={workListWidth} onResize={setWorkListWidth} controls={workListId}/>}
  {selectedOrder?<OrderWorkPanel embedded compactWorkflow={compactWorkflow} id={selectedOrder} orders={mineWork.data} onSelect={selectPrivate} onClose={closePanel} onMobileBack={()=>setSelectedOrder(null)} onChange={async()=>{await Promise.all([refresh(),mineWork.refresh()]);}}/>:<div className="op-process-work-empty"><p>Pilih pekerjaan untuk melihat detail.</p><Button variant="outline" onClick={closePanel}>Kembali ke tabel PROSES CEK</Button></div>}
 </div>:<>
 {loading&&<p role="status" className="mb-2 text-xs text-muted-foreground">{data?'Memperbarui data…':'Memuat pekerjaan…'}</p>}{error&&<div role="alert" className="mb-3 text-sm"><p>{error}</p>{data&&<p>Data terakhir belum berhasil diperbarui.</p>}<Button variant="outline" onClick={()=>void refresh()}>Coba lagi</Button></div>}
 {data&&!data.data.length?<Empty text="Tidak ada pekerjaan sesuai filter."/>:data&&<div className="op-order-table-wrap"><table data-incoming-layout={incomingLayout||undefined} data-process={tab==='process'} data-b2c-process={processLayout||undefined} className="op-order-table w-full text-left text-sm"><caption className="sr-only">Daftar pekerjaan {area}</caption>
 <thead className="border-b text-xs text-muted-foreground"><tr>{columns.concat(canReadNotes?[noteColumn]:[],processLayout?['Aksi']:[]).map(label=><th key={label} data-column={label} scope="col" className="p-2 font-medium">{label}</th>)}</tr></thead>
 <tbody>{tableOrders.map(order=>{
  const inProcess=tab==='process';
  const editable=inProcess&&!error&&ownsActiveOrder(order,user?.id);
  const purpose=inProcess&&order.command==='config_psb'?order.purpose?.trim():undefined;
  const inet=incomingLayout?order.inetMasked:order.inet??order.inetMasked;
  const identifier=order.scIn||(inProcess?inet:order.inetMasked);
  const compactIdentifier=processLayout||incomingLayout;
  const processInet=inet&&inet!==identifier?inet:null;
  const showOwner=processLayout&&!mine;
  const feedback=copyFeedback?.id===order.id?copyFeedback:null;
  const note=notesById.get(order.id);
  const unread=processLayout&&conversationActions?incoming.unreadCount(order.id):0;
  return <tr key={order.id} data-unopened={processLayout&&isUnopenedOrder(order,user?.id)||undefined} data-selected={selectedOrder===order.id} className="border-b last:border-0 hover:bg-muted/40">
 <td className={incomingLayout?'p-2':'p-2 align-top'}>
  <div className={inProcess?(processLayout?'grid min-w-0 gap-1.5':'grid min-w-0 gap-2 lg:grid-cols-2 lg:gap-4'):incomingLayout?'md:[contain:inline-size]':undefined}>
   <div className={(inProcess||incomingLayout)?'flex min-w-0 items-start gap-1.5':'min-w-0'}>
    {(inProcess||incomingLayout)&&identifier&&<Button variant="ghost" size="icon-xs" className="-mt-0.5 max-sm:min-w-10" aria-label="Salin identifier order" title="Salin identifier order" onClick={()=>void copyIdentifier(order.id,identifier)}>{feedback?.copied?<Check aria-hidden="true"/>:<Copy aria-hidden="true"/>}</Button>}
    <div className={compactIdentifier?'min-w-0 flex-1':'min-w-0'}>
     <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
      <Link data-order-id={order.id} aria-haspopup={inProcess&&String(order.ownerId)===String(user?.id)?undefined:'dialog'}
       className={`max-w-full font-medium text-primary underline ${compactIdentifier?'truncate':'break-all'}`}
       title={compactIdentifier?identifier||undefined:undefined} to={`/orders/${order.id}`} onClick={event=>openOrder(event,order.id)}>{identifier||'Order /'+order.command}</Link>
      {!incomingLayout&&<div className="flex flex-wrap gap-1">{processFlags(order)}</div>}
      {validDate&&!inProcess&&!incomingLayout&&<Actions key={`${user?.id}:${order.id}`} compact order={order} refresh={refresh}/>}
     </div>
     {(inProcess||incomingLayout)?(processInet||order.snOnt||showOwner)&&<p className="mt-1 flex flex-wrap gap-x-2 gap-y-1 break-all text-xs tabular-nums text-muted-foreground">
       {processInet&&<span>{processInet}</span>}{order.snOnt&&<span>{order.snOnt}</span>}
       {showOwner&&<span className="basis-full">Petugas: {order.ownerName||'Belum PICK'}</span>}
     </p>:<p className="mt-1 text-[10px] text-muted-foreground [overflow-wrap:anywhere]">SC/IN: {order.scIn||'—'} &middot; INET: {order.inetMasked||'—'}</p>}
     {(inProcess||incomingLayout)&&<span role="status" className={feedback&&!feedback.copied?'text-xs text-destructive':'sr-only'}>{feedback&&(feedback.copied?'Identifier tersalin.':'Gagal menyalin. Pilih teks untuk menyalinnya.')}</span>}
    </div>
   </div>
   {!processLayout&&purpose&&<p className="whitespace-pre-wrap text-xs [overflow-wrap:anywhere]">{purpose}</p>}
  </div>
 </td>
 {processLayout&&<td data-label="Keterangan" data-empty={!purpose||undefined} className="p-2 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{purpose||'—'}</td>}

 {showBima&&<td data-label="BIMA" className="p-2 text-[11px] leading-tight"><BimaValue snapshot={order.bima} now={now}/></td>}
 {tab==='process'?<><td data-label="Kategori" className="p-2 text-xs">{processLayout?commandBadge(order.command):<>{order.module}<span className="block text-muted-foreground">/{order.command}</span></>}</td>{!processLayout&&!mine&&<td data-label="Petugas" className="p-2 text-xs">{order.ownerName||'Belum PICK'}</td>}<td data-label="Durasi" className="p-2 text-xs tabular-nums"><WorkTimer order={order} now={now} accent={processLayout}/></td>{!processLayout&&!mine&&<td data-label="Aksi" className="p-2"><Actions key={`${user?.id}:${order.id}`} compact takeoverOnly order={order} refresh={refresh}/></td>}</>:<><td data-label="Kategori" className="p-3 text-xs">
 {incomingLayout?<div className="op-incoming-line">{commandBadge(order.command)}</div>:<>{order.module}<span className="block text-muted-foreground">/{order.command}</span></>}
 </td>
 <td data-label="Status" className="p-3"><div className={incomingLayout?'op-incoming-line':undefined}><WorkStatusBadge status={order.status} decision={order.decision}/></div></td>
 <td data-label="Petugas" className="p-3 text-xs"><div className={incomingLayout?'op-incoming-line':undefined}>{order.ownerName||'Belum PICK'}</div></td>
 <td data-label="Waktu masuk" className="p-3 text-xs"><div className={incomingLayout?'op-incoming-line':undefined}>{incomingLayout?minutesSince(order.receivedAt,now):new Date(order.receivedAt).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB'}</div></td>{incomingLayout&&<td data-label="Aksi" className="op-incoming-actions p-2">{validDate&&<Actions key={`${user?.id}:${order.id}`} compact pickSize order={order} refresh={refresh}/>}</td>}{!incomingLayout&&<td data-label="Pengerjaan" className="p-3 text-xs tabular-nums"><WorkTimer order={order} now={now}/><FeedbackStatus feedback={order.feedback}/></td>}</>}{canReadNotes&&<td data-label={noteColumn} className="max-w-64 p-2 align-top text-xs max-sm:col-span-full max-sm:max-w-none">
 {inProcess?<HdNoteField key={user?.id} id={order.id} note={note} rows={processLayout?1:2} editable={editable} readError={tableNotes.error} refresh={()=>{void tableNotes.refresh();void refresh();}}/>:<p className="line-clamp-2 whitespace-pre-wrap break-words" title={note?.text}>{tableNotes.error?'Catatan belum tersedia':note?.text||'—'}</p>}
 </td>}
 {processLayout&&<td data-label="Aksi" className="op-process-actions p-2">
  {conversationActions?<Button type="button" size="icon-sm" variant="outline" aria-haspopup="dialog"
     className="op-conversation-action" title="Buka percakapan" data-conversation-order={order.id}
     aria-label={'Buka percakapan ' + (identifier || order.command) + (unread ? ` · ${unread} pesan belum dibaca` : '')}
     onClick={()=>openConversation(order.id)}>
     <Ellipsis aria-hidden="true"/>{unread>0&&<span className="op-alert-count op-conversation-unread" aria-hidden="true">{unread}</span>}
    </Button>
    :editable?<Actions key={`${user?.id}:${order.id}`} quick order={order} refresh={refresh} escalationEnabled={data.capabilities?.escalate===true}/>
   :!error&&!mine&&<Actions key={`${user?.id}:${order.id}`} compact takeoverOnly order={order} refresh={refresh}/>}
 </td>}</tr>;})}</tbody></table></div>}
 <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-4"><span className="text-xs text-muted-foreground">Halaman {page}</span><div className="flex gap-2"><Button variant="outline" disabled={loading||page<=1} onClick={()=>setPage(p=>p-1)}>Sebelumnya</Button><Button variant="outline" disabled={loading||!data?.hasMore||page>=10000} onClick={()=>setPage(p=>p+1)}>Berikutnya</Button></div></div>
 </>}
 </Section>
 {!processWorkspaceVisible&&!compactWorkflow&&<OrderNotifications area={area} showSoundControl={false} showArrivalBanner/>}
 {selectedOrder&&!inlineWorkspace&&<OrderWorkPanel compactWorkflow={compactWorkflow} focusConversation={focusConversation} id={selectedOrder} orders={data?.data||[]} onSelect={setSelectedOrder} onClose={closePanel} onChange={refresh}/>}
 {!processWorkspaceVisible&&<Link className="text-sm text-primary underline" to="/recap">Dashboard Rekap</Link>}
 </>;
}
