import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { request } from './api';

const commands = ['order', 'mo', 'config_psb'] as const;
type Command = typeof commands[number];
type Counts = { valid: number; skipped: number; ignoredStatus: number; invalidDate: number; invalidName: number };
type SyncResult = { status: 'APPLIED' | 'FAILED'; counts?: Counts; error?: string };
type Source = {
  command: Command; spreadsheet: string | null; tab: string | null;
  lastAttempt: string | null; lastSuccess: string | null; result: SyncResult | null;
};
type Info = { sources: Source[]; aliases: { name: string; userId: string | number | null }[]; people: { id: string | number; name: string }[] };
type Feedback = { validation?: Counts; results?: Partial<Record<Command, SyncResult>> };
const base = '/recap/performance-sync/legacy';
const input = 'w-full min-w-0 rounded-md border bg-background px-2 py-1.5';
const card = 'min-w-0 space-y-3 rounded-xl border bg-card p-4';
const format = new Intl.DateTimeFormat('id-ID', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
const when = (value: string | null) => value ? format.format(new Date(value)) + ' WIB' : '—';

function CountList({ counts }: { counts: Counts }) {
  return <div>
    <p>{counts.valid} valid · {counts.skipped} dilewati</p>
    {counts.skipped > 0 && <p className="text-xs text-muted-foreground">Status lain {counts.ignoredStatus} · Tanggal tidak valid {counts.invalidDate} · Nama tidak valid {counts.invalidName}</p>}
  </div>;
}

export default function LegacyPerformanceSettings({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState('');
  const [validation, setValidation] = useState<Partial<Record<Command, Counts>>>({});
  const [outcomes, setOutcomes] = useState<Feedback['results']>({});
  const [name, setName] = useState('');
  const [userId, setUserId] = useState('');

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    request<Info>(base, undefined, controller.signal).then(setInfo).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [open]);

  async function submit(action: 'source' | 'test' | 'sync' | 'mapping', value: object, command?: Command) {
    setError('');
    setBusy(action);
    if (action === 'sync') setOutcomes({});
    if (action === 'test' && command) setValidation(current => ({ ...current, [command]: undefined }));
    try {
      const result = await request<Feedback>(base + '/' + action, value);
      if (command && result.validation) setValidation(current => ({ ...current, [command]: result.validation }));
      if (action === 'mapping' || Object.values(result.results ?? {}).some(item => item.status === 'APPLIED')) onChanged();
      if (result.results) setOutcomes(result.results);
      if (action !== 'test') setInfo(await request<Info>(base));
      if (action === 'mapping') setName('');
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Permintaan gagal.');
    } finally { setBusy(undefined); }
  }

  const unmapped = info?.aliases.filter(alias => alias.userId === null) ?? [];
  return <section className="space-y-3" aria-label="Sumber bot lama">
    <Button variant="outline" aria-expanded={open} onClick={() => { setError(''); setOpen(!open); }}>Pengaturan Bot Lama</Button>
    {open && <>
      {error && <p className="text-destructive" role="alert">{error}</p>}
      {!info && !error && <p role="status">Memuat sumber bot lama…</p>}
      {info && <>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">Sinkronisasi manual bot lama</h3>
          <Button disabled={!!busy || !info.sources.some(source => source.spreadsheet)} onClick={() => void submit('sync', { source: 'all' })}>Sinkronisasi Semua</Button>
        </div>
        {busy === 'sync' && <p role="status">Sinkronisasi sedang berjalan…</p>}
        <div className="grid gap-3 lg:grid-cols-3">
          {commands.map(command => {
            const source = info.sources.find(source => source.command === command);
            const sample = validation[command];
            const result = source?.result;
            const error = outcomes?.[command]?.error ?? result?.error;
            return <form className={card} key={command + '|' + source?.spreadsheet + '|' + source?.tab} aria-label={'Sumber /' + command}
              onChange={() => { if (sample) setValidation(current => ({ ...current, [command]: undefined })); }}
              onSubmit={event => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                const button = (event.nativeEvent as SubmitEvent).submitter;
                void submit(button?.getAttribute('value') === 'test' ? 'test' : 'source',
                  { source: command, spreadsheet: fields.get('spreadsheet'), tab: fields.get('tab') }, command);
              }}>
              <div><h4 className="font-semibold">/{command}</h4><p className="text-sm text-muted-foreground">{source?.spreadsheet ? 'Terkonfigurasi' : 'Belum dikonfigurasi'}</p></div>
              <label className="grid gap-1 text-sm">Spreadsheet ID atau URL<input className={input} required name="spreadsheet" defaultValue={source?.spreadsheet ?? ''} /></label>
              <label className="grid gap-1 text-sm">Nama tab Sheet<input className={input} required maxLength={100} name="tab" defaultValue={source?.tab ?? ''} /></label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" variant="outline" value="test" disabled={!!busy}>Tes Koneksi</Button>
                <Button type="submit" size="sm" disabled={!!busy}>Simpan konfigurasi</Button>
              </div>
              {sample && <div className="text-sm" role="status"><p>Tes koneksi berhasil · Sampel hingga 2.000 baris</p><CountList counts={sample} /></div>}
              <div className="space-y-1 border-t pt-3 text-sm">
                <p>Sinkronisasi terakhir {when(source?.lastAttempt ?? null)}</p>
                <p>Snapshot terakhir berhasil {when(source?.lastSuccess ?? null)}</p>
                <p>Hasil {result?.status === 'APPLIED' ? 'Berhasil' : result?.status === 'FAILED' ? 'Gagal' : 'Belum ada'}</p>
                {result?.counts && <CountList counts={result.counts} />}
                {error && <p role="alert" className="text-destructive">{error}</p>}
              </div>
              <Button type="button" size="sm" variant="outline" disabled={!!busy || !source?.spreadsheet}
                onClick={() => void submit('sync', { source: command })}>Sinkronisasi Manual</Button>
            </form>;
          })}
        </div>
        <section className={card} aria-label="Pemetaan nama HD bot lama">
          <h4 className="font-semibold">Pemetaan nama HD bot lama</h4>
          <p className="text-sm">{unmapped.length} nama belum dipetakan</p>
          <div className="grid items-end gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <label className="grid min-w-0 gap-1 text-sm">Nama bot lama
              <select className={input} value={name} onChange={event => setName(event.target.value)}>
                <option value="">Pilih nama bot lama</option>
                {unmapped.map(alias => <option key={alias.name}>{alias.name}</option>)}
              </select>
            </label>
            <label className="grid min-w-0 gap-1 text-sm">Akun HD
              <select className={input} value={userId} onChange={event => setUserId(event.target.value)}>
                <option value="">Pilih akun HD</option>
                {info.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </label>
            <Button disabled={!!busy || !name || !userId} onClick={() => void submit('mapping', { name, userId })}>Simpan Pemetaan</Button>
          </div>
          <ul className="space-y-1">
            {info.aliases.filter(alias => alias.userId !== null).map(alias => <li key={alias.name} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="break-all">{alias.name}</span>
              <span>→ {info.people.find(person => String(person.id) === String(alias.userId))?.name ?? 'HD nonaktif'}</span>
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void submit('mapping', { name: alias.name, userId: null })}>Hapus pemetaan</Button>
            </li>)}
          </ul>
        </section>
      </>}
    </>}
  </section>;
}
