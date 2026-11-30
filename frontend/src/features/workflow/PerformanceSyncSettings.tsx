import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { request } from './api';

const types = ['MODIFY', 'DISCONNECT'] as const;
export type ExternalWeights = Record<typeof types[number], { done: number; failed: number }>;
type Run = { id: string; state: string; created_at: string; started_at?: string; finished_at: string | null; old_count: number | null; new_count: number | null; actor: string | null; error_message: string | null; counts: Counts | null };
type Counts = { read: number; modify: number; disconnect: number; ignored: number; invalidDate: number; processed: number };
type Info = {
  source?: { link: string; tab: string }; firstHour: number; activeId: string | null; auto: boolean; configured: boolean; next: string | null; last: string | null; busy: boolean;
  history: Run[]; pending: Run | null; pics: { id: string; pic: string; user_id: string | number | null }[];
  people: { id: string | number; name: string }[];
};
const style = 'rounded-md border bg-background px-2 py-1';
const card = 'space-y-3 rounded-xl border bg-card p-4';
const when = (value: string) => new Intl.DateTimeFormat('id-ID', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Jakarta' }).format(new Date(value)) + ' WIB';
function CountList({ data }: { data: Counts }) {
  return <p>Dibaca {data.read} · MODIFY {data.modify} · DISCONNECT {data.disconnect} · Diabaikan {data.ignored} · Tanggal tidak valid {data.invalidDate} · Diproses {data.processed}</p>;
}

function WeightForm({ weights, save, busy }: { weights: ExternalWeights; save: (draft: unknown) => void; busy: boolean }) {
  return <form className={card} onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    save(Object.fromEntries(types.map(type => [type, { completed: Number(fields.get(type + 'done')), cancelled: Number(fields.get(type + 'failed')) }])));
  }}>
    <h3 className="font-semibold">Pengaturan Bobot MODOROSO</h3>
    {types.map(type => <fieldset key={type} className="flex flex-wrap gap-3">
      <legend className="font-medium">{type}</legend>
      {(['done', 'failed'] as const).map(status => <label key={status} className="grid gap-1">
        {status === 'done' ? 'COMPWORK' : 'CANCLWORK'}
        <input name={type + status} className={style + ' w-28'} type="number" min="0" max="10000" step=".01" defaultValue={weights[type][status]} required />
      </label>)}
    </fieldset>)}
    <Button type="submit" disabled={busy}>Simpan Bobot MODOROSO</Button>
  </form>;
}

export default function PerformanceSyncSettings({ weights, superAdmin, onChanged }: { weights: ExternalWeights; superAdmin: boolean; onChanged: () => void }) {
  const [info, setInfo] = useState<Info>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [validation, setValidation] = useState<Counts>();
  const [filter, setFilter] = useState('');
  const [pic, setPic] = useState('');
  const [person, setPerson] = useState('');
  const base = '/recap/performance-sync';
  const lastActive = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!info) return;
    if (lastActive.current !== undefined && lastActive.current !== info.activeId) onChanged();
    lastActive.current = info.activeId;
  }, [info, onChanged]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    request<Info>(base, undefined, controller.signal).then(setInfo).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    const timer = setInterval(() => request<Info>(base, undefined, controller.signal).then(setInfo).catch(() => {}), 10000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [open]);
  async function mutate(action: string, value: unknown) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const result = await request<{ validation?: Counts }>(base + '/' + action, value);
      if (result.validation) setValidation(result.validation);
      if (action === 'weights' || action === 'mapping') onChanged();
      else setInfo(await request<Info>(base));
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Permintaan gagal.');
    } finally { setBusy(false); }
  }
  const unknown = info?.pics.filter(item => item.user_id == null) ?? [];
  return <section className="space-y-3">
    <WeightForm key={JSON.stringify(weights)} weights={weights} busy={busy} save={draft => void mutate('weights', draft)} />
    <Button variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>Monitoring dan Mapping PIC</Button>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {open && !info && !error && <p role="status">Memuat status sinkronisasi…</p>}
    {open && info && <>
      <section className={card}>
        <h3 className="font-semibold">Monitoring Sinkronisasi</h3>
        <p>Auto Sync {info.auto ? 'aktif' : 'nonaktif'} · Jadwal berikutnya {info.next ? when(info.next) : '—'}</p>
        <p>Status {info.pending ? 'Menunggu persetujuan' : info.history[0]?.state ?? 'Belum pernah sinkron'}</p>
        <p>Sinkronisasi terakhir {info.last ? when(info.last) : '—'}</p>
        <Button disabled={busy || info.busy || !info.configured || !!info.pending} onClick={() => void mutate('sync', {})}>Sync Now</Button>
        {info.pending && <div className="space-y-2 rounded-md border p-3">
          <p>Snapshot menunggu persetujuan. Data aktif {info.pending.old_count} baris, kandidat {info.pending.new_count} baris.</p>
          {superAdmin && <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void mutate('decision', { id: info.pending?.id, approve: true })}>Setujui</Button>
            <Button disabled={busy} variant="outline" onClick={() => void mutate('decision', { id: info.pending?.id, approve: false })}>Tolak</Button>
          </div>}
        </div>}
        <details><summary>Riwayat sinkronisasi</summary><ul className="space-y-2">
          {info.history.map(run => <li className="border-b py-2" key={run.id}>
            <strong>{run.state}</strong> · {when(run.created_at)}{run.actor && ' · ' + run.actor}
            {run.started_at && run.finished_at && ' · ' + Math.max(0, Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000)) + ' detik'}
            {run.counts && <CountList data={run.counts} />}{run.error_message && <p>{run.error_message}</p>}
          </li>)}
        </ul></details>
      </section>
      {superAdmin && <form className={card} key={info.source?.link + '|' + info.source?.tab} onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        void mutate(submitter?.id === 'performance-test-source' ? 'test' : 'source', {
          link: fields.get('link'), tab: fields.get('tab'), firstHour: Number(fields.get('hour')), auto: fields.has('auto')
        });
      }}>
        <h3 className="font-semibold">Sumber Google Sheets</h3>
        <label className="grid gap-1">Link Google Sheets<input className={style} type="url" name="link" required defaultValue={info.source?.link} /></label>
        <label className="grid gap-1">Nama tab<input className={style} name="tab" required defaultValue={info.source?.tab} /></label>
        <label className="grid gap-1">Jam awal WIB (interval 6 jam)<input className={style + ' w-24'} type="number" min="0" max="23" name="hour" required defaultValue={info.firstHour} /></label>
        <label className="flex gap-2"><input type="checkbox" name="auto" defaultChecked={info.auto} />Auto Sync</label>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" id="performance-test-source" variant="outline" disabled={busy}>Tes Koneksi</Button>
          <Button type="submit" disabled={busy}>Simpan konfigurasi</Button>
        </div>
        {validation && <div role="status"><p>Validasi sampel hingga 2.000 baris.</p><CountList data={validation} /></div>}
      </form>}
      <section className={card}>
        <h3 className="font-semibold">Mapping PIC</h3>
        <p>{unknown.length} nama PIC belum terhubung</p>
        <label className="grid gap-1">Cari alias PIC<input className={style} value={filter} onChange={event => setFilter(event.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <select aria-label="Nama Google Sheets" className={style} value={pic} onChange={event => setPic(event.target.value)}>
            <option value="">Pilih nama Google Sheets</option>
            {unknown.filter(item => item.pic.toLowerCase().includes(filter.toLowerCase())).map(item => <option key={item.id} value={item.id}>{item.pic}</option>)}
          </select>
          <select aria-label="Nama User HD Work" className={style} value={person} onChange={event => setPerson(event.target.value)}>
            <option value="">Pilih nama HD</option>
            {info.people.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <Button disabled={busy || !pic || !person} onClick={() => void mutate('mapping', { id: pic, userId: person })}>Tambah Alias</Button>
        </div>
        <ul className="space-y-1">{info.pics.filter(item => item.user_id != null).map(item => <li className="flex flex-wrap items-center gap-2" key={item.id}>
          {info.people.find(person => String(person.id) === String(item.user_id))?.name ?? 'HD nonaktif'} · {item.pic}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void mutate('mapping', { id: item.id, userId: null })}>Hapus alias</Button>
        </li>)}</ul>
      </section>
    </>}
  </section>;
}
