import {useEffect,useState,type FormEvent} from 'react';
import {useAuth} from '@/contexts/AuthContext';
import {Button} from '@/components/ui/button';
import {Section} from '../operations/components';
import {request} from '../workflow/api';

type Settings = {enabled:boolean; start:string; stop:string; interval:number};
type Metrics = {found:number; missing:number; totalWO:number; requests:number; pages:number; durationMs:number};
type Status = {
  settings:Settings; state:string; runner:string; scopeOrders:number; uniqueKeys:number;
  metrics:Metrics|null; completedAt:number|null; failedAt:number|null; failure:string|null;
  skippedAt:number|null;
  nextAt:number|null; canControl:boolean; canSync:boolean; canResume:boolean;
};

const statusLabels:Record<string,string> = {
  DISABLED:'NONAKTIF', OUTSIDE_HOURS:'DI LUAR JAM OPERASIONAL', WAITING_RUNNER:'MENUNGGU RUNNER',
  LOGIN_REQUIRED:'PERLU LOGIN ULANG', CONNECTED:'TERHUBUNG', SYNCING:'SINKRONISASI', FAILED:'GAGAL',
  ACCESS_DENIED:'AKSES DITOLAK · SINKRONISASI DIJEDA',
  NO_VALID_IDENTIFIERS:'DILEWATI · TIDAK ADA IDENTIFIER VALID'
};
const runnerLabels:Record<string,string> = {
  OFFLINE:'Offline', CLOSED:'Browser ditutup', STARTING:'Browser sedang disiapkan',
  READY:'Workorder List siap', LOGIN_REQUIRED:'Menunggu login dan MFA', BROWSER_FAILED:'Browser bermasalah'
};
const dt = new Intl.DateTimeFormat('id-ID',{dateStyle:'short',timeStyle:'medium',timeZone:'Asia/Jakarta'});
const date = (value:number|null) => value ? dt.format(value) + ' WIB' : '—';

export default function BimaIntegration() {
  const {user} = useAuth();
  if (user?.role !== 'SUPER_ADMIN' || user.bimaIntegration !== true) return <p>Integrasi BIMA tidak tersedia untuk akun ini.</p>;
  return <SettingsPanel key={user.id}/>;
}

function SettingsPanel() {
  const [status,setStatus] = useState<Status|null>(null);
  const [draft,setDraft] = useState<Settings|null>(null);
  const [readError,setReadError] = useState('');
  const [notice,setNotice] = useState('');
  const [actionError,setActionError] = useState('');
  const [busy,setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const result = await request<Status>('/bima',undefined,controller.signal);
        if (!controller.signal.aborted) { setStatus(result); setReadError(''); }
      } catch (error) {
        if (!controller.signal.aborted) setReadError(error instanceof Error ? error.message : 'Status BIMA belum tersedia.');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void poll(),5000);
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  },[]);

  const form = draft ?? status?.settings;
  const metrics = status?.metrics;
  async function act(action:string, body:unknown, success:string) {
    setBusy(true); setNotice(''); setActionError('');
    try {
      await request('/bima/' + action,body);
      if (action === 'settings') setDraft(null);
      setNotice(success);
      setStatus(await request<Status>('/bima'));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Perintah gagal.');
    } finally {
      setBusy(false);
    }
  }
  function save(event:FormEvent) {
    event.preventDefault();
    if (form) void act('settings',form,'Pengaturan tersimpan.');
  }
  const facts = status && [
    ['Runner / browser',runnerLabels[status.runner] ?? status.runner],
    ['Autentikasi',status.runner==='READY'?'Sesi tersedia':status.runner==='LOGIN_REQUIRED'?'Perlu login ulang':'Belum diketahui'],
    ['Order dalam cakupan',status.scopeOrders], ['Identifier unik',status.uniqueKeys],
    ['Identifier ditemukan',metrics?.found], ['Identifier tidak ditemukan',metrics?.missing],
    ['WO',metrics?.totalWO], ['Durasi terakhir',metrics ? (metrics.durationMs/1000).toLocaleString('id-ID') + ' detik' : null],
    ['Request pada sinkronisasi berhasil terakhir',metrics?.requests], ['Halaman terakhir',metrics?.pages],
    ['Sinkronisasi berhasil terakhir',date(status.completedAt)], ['Perkiraan sinkronisasi berikutnya',date(status.nextAt)],
    ['Kegagalan terakhir',status.failure && status.failure!=='NO_VALID_IDENTIFIERS' ? `${status.failure} · ${date(status.failedAt)}` : null]
  ];

  return <div className="space-y-4">
    <h1 className="text-2xl font-semibold">Integrasi BIMA</h1>
    {readError && <p role="alert" className="text-sm text-destructive">{readError}</p>}
    {actionError && <p role="alert" className="text-sm text-destructive">{actionError}</p>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {form && <Section title="Jadwal" description="Waktu operasional harian menggunakan WIB.">
      <form onSubmit={save} className="space-y-4">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.enabled} onChange={e=>setDraft({...form,enabled:e.target.checked})}/>Aktifkan integrasi</label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block text-sm">Jam mulai<input className="mt-1 block w-full rounded border bg-background p-2" type="time" required value={form.start} onChange={e=>setDraft({...form,start:e.target.value})}/></label>
          <label className="block text-sm">Jam berhenti<input className="mt-1 block w-full rounded border bg-background p-2" type="time" required value={form.stop} onChange={e=>setDraft({...form,stop:e.target.value})}/></label>
          <label className="block text-sm">Interval (menit)<input className="mt-1 block w-full rounded border bg-background p-2" type="number" min={1} max={240} required value={Number.isNaN(form.interval)?'':form.interval} onChange={e=>setDraft({...form,interval:e.target.valueAsNumber})}/></label>
        </div>
        <Button disabled={busy || !draft} type="submit">Simpan pengaturan</Button>
      </form>
    </Section>}
    <Section title="Status koneksi" description={status ? statusLabels[status.state] ?? status.state : 'Memuat status…'}>
      {status?.skippedAt && <p className="mb-3 text-sm">Siklus {date(status.skippedAt)} dilewati. Tidak ada identifier valid dan 0 request dikirim ke BIMA.</p>}
      {facts && <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">{facts.map(([label,value])=><div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="break-words font-medium">{value ?? '—'}</dd></div>)}</dl>}
      <div className="mt-4 flex flex-wrap gap-2">
        {status?.canResume && <Button disabled={busy || Boolean(readError)} onClick={()=>void act('resume-access',{},'Percobaan akses diizinkan kembali.')}>Izinkan lanjut setelah meninjau akses</Button>}
        <Button disabled={busy || Boolean(readError) || !status?.canControl} variant="outline" onClick={()=>void act('login',{},'Perintah login dikirim ke runner.')}>Buka login di PC kantor</Button>
        <Button disabled={busy || Boolean(readError) || !status?.canSync} onClick={()=>void act('sync',{},'Sinkronisasi masuk antrean.')}>Sinkronisasi sekarang</Button>
      </div>
    </Section>
  </div>;
}
