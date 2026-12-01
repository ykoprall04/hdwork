import { useEffect, useState } from 'react';
import { Activity, Archive, Clock, Download, Eye, History, Info, Lock, RefreshCw, Search, Send, Trash2, TriangleAlert, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { request } from '../workflow/api';
import './courier-management.css';

type Direction = 'outgoing' | 'incoming';
type Tab = 'monitoring' | Direction | 'history';
type Action = 'retry' | 'release' | 'clear';
type Row = { id: string; botId: string; state: string; createdAt: string; attempts: number; errorCode: string | null; messageKey: string | null; orderNumber: string | null; orderId: string | null; orderStatus: string | null; hdName: string | null; destination: string | null; thread: string | null; released: number; sequence: string | null; closed: number };
type Detail = Row & { originalMessage?: string | null; outgoingMessage?: string | null; closureOperator: string | null; telegramError: {code:number;description:string|null} | null; history: { action: string; actor: string | null; at: string }[] };
type QueueRow = Row & { actions: Action[] };
type Queue = { rows: QueueRow[]; bots: string[]; total: number; size: number };
type Summary = { sent: number; active: number; held: number; failed: number; pending: number; incomingHeld: number; lastSuccess: string | null; workers: { botId: string; online: boolean; lastHeartbeat: string }[] };
type Impact = { fingerprint: string; clearable: boolean; successors: Pick<Row, 'id' | 'state' | 'messageKey' | 'createdAt'>[] };
const tabs = [{ id:'monitoring', label:'Monitoring', Icon:Activity }, { id:'outgoing', label:'Outgoing', Icon:Send },
  { id:'incoming', label:'Incoming', Icon:Download }, { id:'history', label:'Riwayat', Icon:History }] as const;
const stateLabels: Record<string,string> = { SENT:'Terkirim', DEAD:'Gagal', QUEUED:'Dalam antrean', SENDING:'Sedang dikirim', PENDING:'Menunggu', PROCESSED:'Diproses', IGNORED:'Diabaikan', CLOSED:'Ditutup administratif' };
const actionLabels = {retry:'Retry',release:'Release FIFO',clear:'Bersihkan'};
const actionNames: Record<string,string> = { COURIER_WEB_RETRY:'Retry manual', COURIER_WEB_RELEASE:'Release FIFO', COURIER_WEB_CLEAR:'Penutupan administratif', COURIER_ONLINE_FIFO_DISPOSITION:'Penutupan FIFO online' };
const number = (value?: number) => value == null ? '—' : Number(value).toLocaleString('id-ID');
const timestamp = (value: string | null) => value ? new Date(value).toLocaleString('id-ID', {timeZone:'Asia/Jakarta'}) + ' WIB' : '—';
function age(value: string) {
  const hours = Math.max(0,Math.floor((Date.now()-Date.parse(value))/3600000));
  if (hours < 1) return 'Kurang dari 1 jam';
  return hours < 24 ? `${hours} jam` : `${Math.floor(hours/24)} hari ${hours%24} jam`;
}
const kind = (key: string | null) => key?.split(':').slice(-1)[0]?.toUpperCase() || '—';
const reason = (code: string | null) => ({NETWORK_RETRY_UNCERTAIN:'Gangguan jaringan · hasil tidak pasti', NETWORK:'Gangguan jaringan · hasil tidak pasti', RATE_LIMIT:'Telegram membatasi pengiriman', BAD_REQUEST:'Telegram menolak permintaan', LEASE_EXPIRED:'Lease kedaluwarsa · hasil tidak pasti', HANDLER_FAILED:'Pemrosesan incoming gagal'}[code || ''] || code || '—');

export default function CourierManagement() {
  const { user } = useAuth();
  return user?.role==='SUPER_ADMIN' ? <Management /> : <p role="alert">Pengelolaan Courier hanya tersedia untuk Super Admin.</p>;
}

function Management() {
  const [tab,setTab] = useState<Tab>('monitoring'), [historyDirection,setHistoryDirection] = useState<Direction>('outgoing');
  const [summary,setSummary] = useState<Summary>(), [queue,setQueue] = useState<Queue>();
  const [statusError,setStatusError] = useState('');
  const [error,setError] = useState(''), [notice,setNotice] = useState(''), [revision,refresh] = useState(0);
  const [page,setPage] = useState(1), [search,setSearch] = useState(''), [status,setStatus] = useState(''), [bot,setBot] = useState(''), [minimumAge,setMinimumAge] = useState(''), [sort,setSort] = useState('oldest');
  const [selected,setSelected] = useState<string[]>([]), [loading,setLoading] = useState(false);
  const [detail,setDetail] = useState<Detail>(), [detailError,setDetailError] = useState(''), [detailOpen,setDetailOpen] = useState(false);
  const [decision,setDecision] = useState<{action:Action; ids:string[]; impact?:Impact}>(), [decisionError,setDecisionError] = useState(''), [busy,setBusy] = useState(false), [clearSuccessors,setClearSuccessors] = useState(false);
  const direction = tab==='history' ? historyDirection : tab==='incoming' ? 'incoming' : 'outgoing';
  const root = '/courier/'+direction;
  const mutable = tab==='incoming'||tab==='outgoing';
  const reset = () => {setPage(1);setSelected([]);};
  const reload = () => {setSelected([]);refresh(n=>n+1);};
  function switchTab(next: Tab) {
    setTab(next);setStatus('');setBot('');setSearch('');setMinimumAge('');reset();
  }
  useEffect(()=>{
    let current=true;
    request<Summary>('/courier/status').then(data=>{if(current){setSummary(data);setStatusError('');}}).catch(e=>{if(current){setSummary(undefined);setStatusError(e.message);}});
    return ()=>{current=false;};
  },[revision]);
  useEffect(()=>{
    if(tab==='monitoring')return;
    let current=true;
    setLoading(true);setError('');
    const query=new URLSearchParams({page:String(page),sort,history:String(tab==='history')});
    if(search.trim())query.set('search',search.trim());
    if(status)query.set('status',status);
    if(bot)query.set('bot',bot);
    if(minimumAge)query.set('age',minimumAge);
    const timer=setTimeout(()=>{
      request<Queue>(root+'/queue?'+query).then(data=>{if(current)setQueue(data);})
        .catch(e=>{if(current){setQueue(undefined);setError(e.message);}}).finally(()=>{if(current)setLoading(false);});
    },search ? 250 : 0);
    return ()=>{current=false;clearTimeout(timer);};
  },[root,tab,page,sort,search,status,bot,minimumAge,revision]);

  async function openDetail(id:string) {
    setDetail(undefined);setDetailError('');setDetailOpen(true);
    try {setDetail(await request<Detail>(root+'/queue/'+id));}
    catch(e) {setDetailError((e as Error).message);}
  }
  async function confirmAction(action:Action,ids:string[]) {
    setDecision({action,ids});setDecisionError('');setClearSuccessors(false);
    if(action!=='release')return;
    setBusy(true);
    try {
      const impact=await request<Impact>(root+'/impact',{action,ids});
      setDecision({action,ids,impact});
    } catch(e) {setDecisionError((e as Error).message);}
    finally {setBusy(false);}
  }
  async function apply() {
    if(!decision)return;
    setBusy(true);setDecisionError('');setNotice('');
    try {
      const {updated}=await request<{updated:number}>(root+'/actions',{action:decision.action,ids:decision.ids,confirm:true,fingerprint:decision.impact?.fingerprint,clearSuccessors});
      setNotice(decision.action==='retry'?`${updated} pesan dikembalikan ke antrean Courier.`:decision.action==='release'?'Penghalang FIFO dilepas.':`${updated} antrean ditutup secara administratif.`);
      setDecision(undefined);setDetailOpen(false);reset();reload();
    } catch(e) {setDecisionError((e as Error).message);}
    finally {setBusy(false);}
  }

  const workers=summary?.workers||[];
  const online=workers.filter(worker=>worker.online).length;
  const workerStatus=workers.length ? online===workers.length?'Online':online?'Sebagian online':'Offline' : 'Belum diketahui';
  const rows=loading?[]:queue?.rows||[];
  const pages=Math.max(1,Math.ceil((queue?.total||0)/(queue?.size||10)));
  const selectable=rows.filter(row=>row.actions.length>0);
  const pageAll=selectable.length>0&&selectable.every(row=>selected.includes(row.id));
  const canActOnSelection=(action:Action)=>selected.length>0&&selected.every(id=>rows.some(row=>row.id===id&&row.actions.includes(action)));
  const toggle=(id:string)=>setSelected(ids=>ids.includes(id)?ids.filter(item=>item!==id):[...ids,id]);
  const cards=[{Icon:Send,label:'Terkirim',value:summary?.sent,note:'Total pesan berhasil dikirim',color:'green'},
    {Icon:Clock,label:'Antrean Aktif',value:summary?.active,note:'Menunggu atau sedang dikirim',color:'blue'},
    {Icon:TriangleAlert,label:'Tertahan / Bermasalah',value:summary?.held,note:'Perlu peninjauan operator',color:'amber'},
    {Icon:Archive,label:'Incoming Tertahan',value:summary?.incomingHeld,note:'Tertahan kebijakan routing',color:'purple'}];
  return <section className="courier-page">
    <header className="courier-heading">
      <Send aria-hidden className="courier-plane" />
      <div><h1>Pengelolaan Courier</h1><p>Monitoring, antrean, dan pengelolaan pengiriman pesan.</p></div>
      <div className="courier-health"><span data-online={online>0}>{online===workers.length&&online>0?'Operasional':workerStatus}</span><span>Worker: {workerStatus}</span><span>MySQL: {summary?'Terhubung':'Belum diketahui'}</span></div>
    </header>
    <div className="courier-cards">{cards.map(({Icon,label,value,note,color})=><article key={label} data-color={color}><span className="courier-icon"><Icon aria-hidden /></span><div><h2>{label}</h2><strong>{number(value)}</strong><p>{note}</p></div></article>)}</div>
    <nav className="courier-tabs" aria-label="Pengelolaan Courier">{tabs.map(({id,label,Icon})=><button key={id} type="button" aria-current={tab===id?'page':undefined} onClick={()=>{setError('');switchTab(id);}}><Icon aria-hidden />{label}</button>)}</nav>
    {notice&&<p className="courier-notice" role="status">{notice}</p>}
    {(error||tab==='monitoring'&&statusError)&&<p className="courier-error" role="alert">{error||statusError}</p>}
    {tab==='monitoring'?<>
      <div className="courier-toolbar"><div><h2>Monitoring Courier</h2><p>Status worker dan antrean saat ini.</p></div><Button variant="outline" onClick={()=>{setError('');reload();}}><RefreshCw/>Muat Ulang</Button></div>
      {!summary&&!statusError?<p role="status">Memuat monitoring…</p>:summary&&<><dl className="courier-facts"><div><dt>Incoming pending</dt><dd>{number(summary.pending)}</dd></div><div><dt>Kegagalan tercatat</dt><dd>{number(summary.failed)}</dd></div><div><dt>Pengiriman sukses terakhir</dt><dd>{timestamp(summary.lastSuccess)}</dd></div></dl>
      <h3>Heartbeat worker</h3>{workers.length?workers.map(worker=><p key={worker.botId}>{worker.botId} · {worker.online?'Online':'Offline'} · {timestamp(worker.lastHeartbeat)}</p>):<p>Belum ada heartbeat worker.</p>}</>}
    </>:<>
      <div className="courier-toolbar"><div><h2>{tab==='history'?'Riwayat Courier':tab==='incoming'?'Antrean Incoming':'Antrean Outgoing'}</h2><p>{tab==='history'?'Hasil pemrosesan dan penutupan administratif.':tab==='incoming'?'Antrean pesan dari Telegram ke Web.':'Antrean pesan dari Web ke Telegram.'}</p></div>
        <div className="courier-actions"><Button variant="outline" onClick={reload}><RefreshCw/>Muat Ulang</Button>
        {mutable&&direction==='outgoing'&&<><Button variant="outline" disabled={!canActOnSelection('retry')} onClick={()=>void confirmAction('retry',selected)}><RefreshCw/>Retry Terpilih</Button><Button variant="outline" disabled={selected.length!==1||!canActOnSelection('release')} onClick={()=>void confirmAction('release',selected)}><Lock/>Release FIFO</Button></>}
        {mutable&&<Button variant="destructive" disabled={!canActOnSelection('clear')} onClick={()=>void confirmAction('clear',selected)}><Trash2/>Bersihkan Terpilih</Button>}</div>
      </div>
      <div className="courier-filters">
        <label className="courier-search"><Search aria-hidden/><input aria-label="Cari order atau pesan" placeholder="Cari order / pesan..." value={search} onChange={e=>{setSearch(e.target.value);reset();}} maxLength={100}/></label>
        {tab==='history'&&<label>Arah<select aria-label="Arah" value={historyDirection} onChange={e=>{setHistoryDirection(e.target.value as Direction);setBot('');setStatus('');reset();}}><option value="outgoing">Outgoing</option><option value="incoming">Incoming</option></select></label>}
        <label>Status<select aria-label="Status" value={status} onChange={e=>{setStatus(e.target.value);reset();}}><option value="">Semua Status</option>{(tab==='history'?(direction==='outgoing'?['SENT','DEAD','CLOSED']:['PROCESSED','IGNORED','DEAD','CLOSED']):direction==='outgoing'?['QUEUED','SENDING','DEAD']:['PENDING','DEAD']).map(value=><option key={value} value={value}>{stateLabels[value]}</option>)}</select></label>
        <label>Umur Antrean<select aria-label="Umur Antrean" value={minimumAge} onChange={e=>{setMinimumAge(e.target.value);reset();}}><option value="">Semua Umur</option>{[1,7,30].map(days=><option key={days} value={days}>Minimal {days} hari</option>)}</select></label>
        <label>Bot<select aria-label="Bot" value={bot} onChange={e=>{setBot(e.target.value);reset();}}><option value="">Semua Bot</option>{(queue?.bots||[]).map(value=><option key={value}>{value}</option>)}</select></label>
        {queue&&<p>{queue.total?`Menampilkan ${number((page-1)*queue.size+1)}–${number(Math.min(page*queue.size,queue.total))} dari ${number(queue.total)} antrean`:'0 antrean'}</p>}
      </div>
      <div className="courier-table-wrap"><table className="courier-table"><thead><tr>{mutable&&<th><input type="checkbox" aria-label="Pilih semua di halaman" checked={pageAll} disabled={!selectable.length} onChange={()=>setSelected(pageAll?[]:selectable.map(row=>row.id))}/></th>}<th>Order</th><th>Jenis Pesan</th><th>Status</th><th><button onClick={()=>{setSort(sort==='oldest'?'newest':'oldest');reset();}}>Umur Antrean {sort==='oldest'?'↓':'↑'}</button></th><th>Bot</th><th>Keterangan</th><th>Aksi</th></tr></thead>
        <tbody>{rows.map(row=>{
          const badge=row.closed?'CLOSED':row.state;
          return <tr key={row.id}>{mutable&&<td><input type="checkbox" aria-label={`Pilih ${row.orderNumber||row.id}`} disabled={!row.actions.length} checked={selected.includes(row.id)} onChange={()=>toggle(row.id)}/></td>}
            <td><button className="courier-order" onClick={()=>void openDetail(row.id)}>{row.orderNumber||row.orderId?.slice(0,8)||row.id.slice(0,8)}</button></td><td><span className="courier-kind" data-kind={kind(row.messageKey)}>{kind(row.messageKey)}</span></td><td><span className="courier-badge" data-state={badge}>{stateLabels[badge]||badge}</span></td><td>{age(row.createdAt)}</td><td>{row.botId}</td><td>{reason(row.errorCode)}</td>
            <td><div className="courier-row-actions"><Button size="sm" variant="outline" onClick={()=>void openDetail(row.id)}><Eye/>Detail</Button>
              {mutable&&row.actions.includes('retry')&&<Button size="sm" variant="outline" onClick={()=>void confirmAction('retry',[row.id])}><RefreshCw/>Retry</Button>}
              {row.actions.includes('release')&&<Button size="sm" variant="outline" onClick={()=>void confirmAction('release',[row.id])}><Lock/>Release</Button>}
              {mutable&&row.actions.includes('clear')&&<Button size="icon-sm" variant="outline" aria-label="Bersihkan antrean" onClick={()=>void confirmAction('clear',[row.id])}><Trash2/></Button>}
            </div></td></tr>;
        })}</tbody></table>
        {loading&&<p className="courier-empty" role="status">Memuat antrean…</p>}
        {!loading&&!error&&queue&&!rows.length&&<p className="courier-empty">Tidak ada antrean untuk filter ini.</p>}
      </div>
      <div className="courier-pagination"><span>{mutable&&`${number(selected.length)} dipilih`}</span><Button variant="outline" disabled={page<=1} onClick={()=>{setSelected([]);setPage(page-1);}}>Sebelumnya</Button><span>{page} / {pages}</span><Button variant="outline" disabled={page>=pages} onClick={()=>{setSelected([]);setPage(page+1);}}>Berikutnya</Button></div>
      {mutable&&<aside className="courier-help"><Info aria-hidden/><strong>Keterangan tindakan</strong><span>Detail membuka metadata dan audit.</span>{direction==='outgoing'&&<><span>Retry mengantrekan ulang pesan yang aman.</span><span>Release meninjau dampak FIFO.</span></>}<span>Bersihkan menutup antrean tanpa mengulang pesan.</span></aside>}
    </>}
    <Dialog open={detailOpen} onOpenChange={setDetailOpen}><DialogContent className="courier-dialog courier-detail"><Button className="courier-detail-close" variant="ghost" size="icon-sm" aria-label="Tutup detail" onClick={()=>setDetailOpen(false)}><X/></Button><DialogTitle>Detail antrean</DialogTitle><DialogDescription>Informasi order dan pengiriman Courier.</DialogDescription>
      {detailError?<p role="alert">{detailError}</p>:detail?<><dl className="courier-facts">{Object.entries({'Nomor order':detail.orderNumber||detail.orderId,'Status antrean':`${stateLabels[detail.closed?'CLOSED':detail.state]||detail.state} (${detail.state})`,'Status order':detail.orderStatus,'Nama HD':detail.hdName,'Jenis pesan':kind(detail.messageKey),'Bot':detail.botId,'Tujuan':detail.thread&&detail.thread!=='null'?`${detail.destination} · topik ${detail.thread}`:detail.destination,'Dibuat':timestamp(detail.createdAt),'Umur':age(detail.createdAt),'Percobaan':detail.attempts,'Penyebab':detail.telegramError?[reason(detail.errorCode),`Telegram ${detail.telegramError.code}`,detail.telegramError.description].filter(Boolean).join(' · '):reason(detail.errorCode),...(direction==='outgoing'?{'FIFO':detail.released?'Dilepas':detail.sequence?'Urutan '+detail.sequence:'—'}:{})}).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value??'—'}</dd></div>)}</dl>{[ [detail.originalMessage===detail.outgoingMessage?'Pesan tersimpan':'Pesan asli Telegram',detail.originalMessage], ['Pesan outgoing',detail.originalMessage!==detail.outgoingMessage?detail.outgoingMessage:null] ].map(([label,message])=>message&&<section key={label} className="courier-message"><h3>{label}</h3><p>{message}</p></section>)}<section><h3>Riwayat tindakan</h3>{detail.closed&&<p>Ditutup administratif{detail.closureOperator&&` · ${detail.closureOperator}`}</p>}{detail.history.length?<ul>{detail.history.map((entry,i)=><li key={i}>{timestamp(entry.at)} · {actionNames[entry.action]||entry.action}{entry.actor&&' · Operator '+entry.actor}</li>)}</ul>:<p>Belum ada catatan audit tindakan.</p>}</section></>:<p role="status">Memuat detail…</p>}
    </DialogContent></Dialog>
    <Dialog open={Boolean(decision)} onOpenChange={open=>{if(!open&&!busy)setDecision(undefined);}}><DialogContent className="courier-dialog">
      <DialogTitle>{decision?actionLabels[decision.action]:'Konfirmasi'}</DialogTitle>
      <DialogDescription>{decision?.action==='clear'?'Tutup antrean tanpa memproses ulang pesan. Jika ada pesan penerus, penghalang FIFO ditinjau terpisah.':decision?.action==='retry'?'Antrean yang memenuhi syarat akan diproses oleh worker Courier.':'Tinjau pesan berikutnya sebelum melepaskan penghalang.'}</DialogDescription>
      {decisionError&&<p className="courier-error" role="alert">{decisionError}</p>}
      {decision?.impact&&<>{decision.impact.successors.length?<ol className="courier-successors">{decision.impact.successors.map(row=><li key={row.id}>{kind(row.messageKey)} · {row.id.slice(0,8)} · {age(row.createdAt)} · {stateLabels[row.state]}</li>)}</ol>:<p>Tidak ada pesan penerus saat ini.</p>}{decision.impact.clearable&&decision.impact.successors.length>0&&<label><input type="checkbox" checked={clearSuccessors} onChange={e=>setClearSuccessors(e.target.checked)}/> Bersihkan semua pesan penerus yang belum pernah dicoba</label>}</>}
      <div className="courier-actions"><Button variant="outline" disabled={busy} onClick={()=>setDecision(undefined)}>Batal</Button><Button variant={decision?.action==='clear'?'destructive':'default'} disabled={busy||decision?.action==='release'&&!decision.impact} onClick={()=>void apply()}>{busy?'Memproses…':`Konfirmasi (${decision?.ids.length||0})`}</Button></div>
    </DialogContent></Dialog>
  </section>;
}
