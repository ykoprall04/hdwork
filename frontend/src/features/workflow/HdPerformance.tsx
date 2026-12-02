import { useEffect, useRef, useState } from 'react';
import { Activity, ChartColumnIncreasing, Layers, RefreshCw, Save, Settings, Trophy, UserRound, Users, X } from 'lucide-react';
import './performance-analytics.css';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { request } from './api';
import PerformanceSyncSettings, { type ExternalWeights } from './PerformanceSyncSettings';
import LegacyPerformanceSettings from './LegacyPerformanceSettings';

const commands = ['order', 'config_psb', 'mo', 'req'] as const;
type Command = typeof commands[number] | 'MODIFY' | 'DISCONNECT';
const label = (command: Command) => command === 'MODIFY' ? 'MO' : command === 'DISCONNECT' ? 'DO' : '/' + command;
type Counts = { done: number; failed: number; points: number; legacyDone?: number };
type Person = Counts & { id: string; name: string; commands: Record<Command, Counts> };
type Weights = Record<typeof commands[number], Pick<Counts, 'done' | 'failed'>>;
type Draft = Record<typeof commands[number], { done: string; failed: string }>;
type Data = {
  people: Person[]; commands: Command[]; weights?: Weights; version?: string; years: number[]; syncEnabled?: boolean; legacyEnabled?: boolean; modoroso?: boolean; externalWeights?: ExternalWeights;
  from: string; to: string; totals: Counts & { active: number; average: number };
};
type Period = 'daily' | 'weekly' | 'monthly';

const colors: Record<Command, string> = { order: '#217be8', config_psb: '#9169df', mo: '#0d9e9f', req: '#e59a28', MODIFY: '#db2777', DISCONNECT: '#6366f1' };
const dates = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' });
const monthName = new Intl.DateTimeFormat('id-ID', { month: 'long', timeZone: 'UTC' });
const dateLabel = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const number = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const panel = 'min-w-0 rounded-2xl border border-blue-100 bg-card p-4 shadow-sm dark:border-border sm:p-5';
const input = 'h-10 min-w-0 rounded-lg border bg-background px-2.5 text-sm';
const periods = { daily: 'Harian', weekly: 'Mingguan', monthly: 'Bulanan' };
const iso = (date: Date) => date.toISOString().slice(0, 10);
const dateAt = (key: string) => new Date(key + 'T00:00:00Z');
const shift = (key: string, days: number) => iso(new Date(+dateAt(key) + days * 86400000));
const monday = (key: string) => shift(key, -(dateAt(key).getUTCDay() + 6) % 7);
const range = (from: string, to: string) => [from, ...(from === to ? [] : [to])].map(key => dateLabel.format(dateAt(key))).join(' – ');

function Heading({ icon: Icon, title, description }: { icon: typeof Activity; title: string; description: string }) {
  return <div className="mb-3 flex items-start gap-3">
    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-blue-500/10 text-primary"><Icon aria-hidden className="size-5" /></span>
    <div><h2 className="font-semibold">{title}</h2><p className="text-xs text-muted-foreground">{description}</p></div>
  </div>;
}

export default function HdPerformance() {
  const { user } = useAuth();
  const canManageWeights = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';
  const [area, setArea] = useState('ALL');
  const [period, setPeriod] = useState<Period>('weekly');
  const [date, setDate] = useState(() => dates.format(new Date()));
  const [reload, setReload] = useState(0);
  const [detail, setDetail] = useState('');
  const detailTrigger = useRef<HTMLElement | null>(null);
  const [result, setResult] = useState<{ key: string; data?: Data; error?: string }>();
  const query = new URLSearchParams({ area, period, date }).toString();
  const key = query + ':' + reload;
  const data = result?.key === key ? result.data : undefined;
  const error = result?.key === key ? result.error : undefined;

  useEffect(() => {
    const controller = new AbortController();
    request<Data>('/recap/performance?' + query, undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult({ key, data }); })
      .catch(error => { if (!controller.signal.aborted) setResult({ key, error: error.message }); });
    return () => controller.abort();
  }, [key, query]);

  const year = Number(date.slice(0, 4)), month = Number(date.slice(5, 7));
  const first = date.slice(0, 7) + '-01';
  const last = iso(new Date(Date.UTC(year, month, 0)));
  const weekOptions: { start: string; anchor: string }[] = [];
  for (let start = monday(first); start <= last; start = shift(start, 7)) {
    weekOptions.push({ start, anchor: start < first ? first : start });
  }
  const years = [...new Set([year, Number(dates.format(new Date()).slice(0, 4)), ...(result?.data?.years ?? []).filter(value => value >= 2000 && value <= 2099)])].sort((a, b) => b - a);
  const selectMonth = (year: number, month: number) => setDate(iso(new Date(Date.UTC(year, month - 1, 1))));
  const update = () => setReload(value => value + 1);
  const person = data?.people.find(person => person.id === detail);
  const openDetail = (id: string) => {
    detailTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDetail(id);
  };
  const closeDetail = () => {
    const trigger = detailTrigger.current;
    setDetail('');
    requestAnimationFrame(() => trigger?.focus({ preventScroll: true }));
  };

  return <section aria-label="Performansi HD" className="min-w-0 space-y-4">
    <header className="pa-heading flex flex-wrap items-center justify-between gap-4">
      <div className="flex items-center gap-3">
        <span className="pa-title-icon"><ChartColumnIncreasing aria-hidden /></span>
        <div><h2 className="text-2xl font-bold tracking-tight sm:text-3xl">Performance Analytics</h2>
          <p className="text-sm text-muted-foreground">Distribusi produktivitas tim HD berdasarkan bobot pekerjaan</p></div>
      </div>
      <Button size="icon" aria-label="Muat ulang performansi" onClick={update}><RefreshCw aria-hidden /></Button>
    </header>
    <div className="pa-filters flex flex-wrap items-end gap-3">
      <label className="grid flex-1 gap-1 text-xs font-medium sm:flex-none">Modul
        <select aria-label="Modul performansi" className={input + ' sm:w-36'} value={area} onChange={event => setArea(event.target.value)}>
          <option>ALL</option><option>TIAL</option><option>LOGIC</option>{(data ?? result?.data)?.modoroso && <option>MODOROSO</option>}
        </select>
      </label>
      <div className="order-3 w-full space-y-1 sm:order-0 sm:w-auto">
        <p className="text-xs font-medium">Periode</p>
        <div role="group" aria-label="Periode performansi" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-0.5">
          {Object.entries(periods).map(([value, label]) => <Button key={value} size="sm" aria-pressed={value === period}
            variant={value === period ? 'default' : 'ghost'} onClick={() => setPeriod(value as Period)}>{label}</Button>)}
        </div>
      </div>
      <label className="grid flex-1 gap-1 text-xs font-medium sm:flex-none">Bulan
        <select className={input} value={month} onChange={event => selectMonth(year, Number(event.target.value))}>
          {Array.from({ length: 12 }, (_, index) => <option key={index} value={index + 1}>{monthName.format(new Date(Date.UTC(2020, index, 1)))}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs font-medium">Tahun
        <select className={input} value={year} onChange={event => selectMonth(Number(event.target.value), month)}>
          {years.map(year => <option key={year}>{year}</option>)}
        </select>
      </label>
      {period === 'daily' && <label className="order-4 grid w-full gap-1 text-xs font-medium sm:order-0 sm:w-auto">Tanggal WIB
        <input type="date" className={input} min={first} max={last} value={date}
          onChange={event => { if (event.target.value && event.target.value >= first && event.target.value <= last) setDate(event.target.value); }} />
      </label>}
      {period === 'weekly' && <label className="order-4 grid w-full min-w-0 gap-1 text-xs font-medium sm:order-0 sm:w-auto">Minggu WIB
        <select className={input} value={monday(date)} onChange={event => {
          const selected = weekOptions.find(week => week.start === event.target.value);
          if (selected) setDate(selected.anchor);
        }}>
          {weekOptions.map(({ start }) => <option value={start} key={start}>{range(start, shift(start, 6))}</option>)}
        </select>
      </label>}
    </div>

    {!data && !error && <p role="status" className={panel + ' py-10 text-center text-sm text-muted-foreground'}>Memuat performansi…</p>}
    {error && <div role="alert" className={panel + ' flex flex-wrap items-center gap-2 text-sm text-destructive'}>
      <p>{error}</p><Button size="sm" variant="outline" onClick={update}>Coba lagi</Button>
    </div>}

    {data && <Analytics data={data} onSelect={openDetail} />}
    {person && data && <PersonDialog person={person} data={data} area={area} onClose={closeDetail} />}
    {data && <>
      {canManageWeights && data.weights && data.version && <WeightCard key={data.version} weights={data.weights} version={data.version} onSaved={update} />}
    </>}
    {canManageWeights && (result?.data?.syncEnabled || result?.data?.legacyEnabled) && <section className="space-y-3" aria-label="Sumber data performansi">
      {result.data.syncEnabled && result.data.externalWeights && <PerformanceSyncSettings weights={result.data.externalWeights} superAdmin={user?.role === 'SUPER_ADMIN'} onChanged={update} />}
      {result.data.legacyEnabled && user?.role === 'SUPER_ADMIN' && <LegacyPerformanceSettings onChanged={update} />}
    </section>}
    <p className="text-xs leading-relaxed text-muted-foreground">
      Periode memakai WIB dan waktu penyelesaian terakhir untuk pekerjaan Web. {data?.syncEnabled && 'MO dan DO memakai TANGGAL ORDER dari MODOROSO.'} {data?.legacyEnabled && 'Bot lama memakai tanggal dari snapshot Google Sheets dan nama yang sudah dipetakan.'} Penyelesaian Web dihitung dari audit yang cocok dengan pelaku. Order yang dibuka kembali masuk hitungan setelah diselesaikan kembali. Bobot aktif berlaku untuk semua periode.
    </p>
  </section>;
}

function WeightCard({ weights, version, onSaved }: { weights: Weights; version: string; onSaved: () => void }) {
  const [draft, setDraft] = useState<Draft>(() => Object.fromEntries(commands.map(command => [command,
    { done: String(weights[command].done), failed: String(weights[command].failed) }
  ])) as Draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const invalid = commands.some(command => Object.values(draft[command]).some(value => !/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) > 10000));
  const changed = commands.some(command => (['done', 'failed'] as const).some(status => Number(draft[command][status]) !== weights[command][status]));
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy || invalid || !changed) return;
    setBusy(true); setError('');
    try {
      const next = Object.fromEntries(commands.map(command => [command, { done: Number(draft[command].done), failed: Number(draft[command].failed) }]));
      await request('/recap/performance/weights', { version, weights: next });
      onSaved();
    } catch (error) { setError(error instanceof Error ? error.message : 'Bobot gagal disimpan.'); }
    finally { setBusy(false); }
  }
  return <article className={panel}>
    <Heading icon={Settings} title="Pengaturan Bobot" description="Atur bobot DONE dan GAGAL per perintah, 0–10.000 dengan maksimal dua desimal." />
    <form onSubmit={save}>
      <table className="w-full table-fixed overflow-hidden rounded-lg text-sm">
        <thead className="bg-muted"><tr><th className="px-2 py-2 text-left">Perintah</th><th className="bg-emerald-500/10 px-1">Bobot DONE</th><th className="bg-amber-500/10 px-1">Bobot GAGAL</th></tr></thead>
        <tbody>{commands.map(command => <tr key={command} className="border-b">
          <th scope="row" className="px-2 py-2 text-left font-medium">/{command}</th>
          {(['done', 'failed'] as const).map(status => <td key={status} className="px-1 py-1.5 text-center">
            <input aria-label={`Bobot ${status === 'done' ? 'DONE' : 'GAGAL'} /${command}`} type="number" min="0" max="10000" step="0.01" required
              className={input + ' w-full max-w-24 text-center tabular-nums'} value={draft[command][status]} disabled={busy}
              onChange={event => setDraft({ ...draft, [command]: { ...draft[command], [status]: event.target.value } })} />
          </td>)}
        </tr>)}</tbody>
      </table>
      {error && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-destructive">
        <p>{error}</p><Button type="button" size="sm" variant="outline" onClick={onSaved}>Muat ulang bobot</Button>
      </div>}
      <div className="mt-3 flex justify-end"><Button type="submit" disabled={busy || invalid || !changed}>
        <Save aria-hidden />{busy ? 'Menyimpan…' : 'Simpan Bobot'}
      </Button></div>
    </form>
  </article>;
}

function Analytics({ data, onSelect }: { data: Data; onSelect: (id: string) => void }) {
  const [view, setView] = useState<'overview' | 'breakdown'>('overview');
  const [categorised, setCategorised] = useState(false);
  const [sort, setSort] = useState('points');
  const [page, setPage] = useState(0);
  const alphabetical = (a: Person, b: Person) => a.name.localeCompare(b.name, 'id');
  const ranked = [...data.people].sort((a, b) => b.points - a.points || alphabetical(a, b));
  const ordered = sort === 'name' ? [...data.people].sort(alphabetical) : ranked;
  const leader = ranked[0];
  const cards = [
    { title: 'Total Poin', value: data.totals.points, Icon: Trophy, tone: 'blue' },
    { title: 'Rata-rata per HD', value: data.totals.average, Icon: Users, tone: 'green' },
    { title: 'Poin Tertinggi', value: leader?.points ?? 0, Icon: ChartColumnIncreasing, tone: 'amber', subtitle: leader?.name },
    { title: 'Jumlah HD', value: data.totals.active, Icon: UserRound, tone: 'violet' },
  ];
  const lastPage = Math.max(0, Math.ceil(ordered.length / 15) - 1);
  const currentPage = Math.min(page, lastPage);
  return <>
    <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {cards.map(({ title, value, Icon, tone, subtitle }) => <div className="pa-surface pa-stat" key={title}>
        <span className={'pa-stat-icon pa-' + tone}><Icon aria-hidden /></span>
        <div className="min-w-0"><dt>{title}</dt><dd>{number.format(value)}</dd>{subtitle && <p>{subtitle}</p>}</div>
      </div>)}
    </dl>
    <section className="pa-frame">
      <div className="pa-toolbar">
        <div className="pa-segment" role="group" aria-label="Tampilan performansi">
          <Button aria-pressed={view === 'overview'} variant={view === 'overview' ? 'default' : 'ghost'} onClick={() => setView('overview')}><ChartColumnIncreasing aria-hidden />Overview</Button>
          <Button aria-pressed={view === 'breakdown'} variant={view === 'breakdown' ? 'default' : 'ghost'} onClick={() => setView('breakdown')}><Layers aria-hidden />Breakdown Pekerjaan</Button>
        </div>
        {view === 'overview' && <div className="pa-segment" role="group" aria-label="Tampilan grafik">
          <Button aria-pressed={!categorised} variant={!categorised ? 'default' : 'ghost'} onClick={() => setCategorised(false)}>Total Poin</Button>
          <Button aria-pressed={categorised} variant={categorised ? 'default' : 'ghost'} onClick={() => setCategorised(true)}>Per Kategori</Button>
        </div>}
        <label className="sr-only" htmlFor="performance-sort">Urutkan performansi</label>
        <select id="performance-sort" className={input} value={sort} onChange={event => { setSort(event.target.value); setPage(0); }}>
          <option value="points">Urutkan: Total Poin (Tertinggi)</option><option value="name">Urutkan: Nama A–Z</option>
        </select>
      </div>
      {view === 'overview' ? <div className="pa-grid">
        <article className="pa-surface pa-content">
          <h3>Total Poin per HD</h3><p>Akumulasi poin berdasarkan bobot pekerjaan</p>
          <PerformanceBars people={ordered} selected={data.commands} average={data.totals.average} categorised={categorised} onSelect={onSelect} />
        </article>
        <article className="pa-surface pa-content">
          <div className="flex items-start gap-2"><Trophy aria-hidden className="mt-1 size-5 text-amber-500" /><div><h3>Peringkat Performansi HD</h3><p>Berdasarkan total poin</p></div></div>
          <ol className="pa-ranking" aria-label="Peringkat Performansi HD">
            {ranked.map((person, index) => <li key={person.id}>
              <button type="button" onClick={() => onSelect(person.id)}><span>{index + 1}</span><span>{person.name}</span><strong>{number.format(person.points)}</strong></button>
            </li>)}
          </ol>
          {!ranked.length && <p className="mt-4">Tidak ada HD aktif.</p>}
        </article>
      </div> : <article className="pa-surface pa-content">
        <h3>Breakdown Pekerjaan</h3><p>{number.format(data.totals.done)} selesai · {number.format(data.totals.failed)} gagal · {number.format(data.totals.points)} poin</p>
        <div className="pa-table-scroll mt-3">
          <table className="pa-table"><thead><tr><th>Nama HD</th><th>Selesai</th><th>Gagal</th><th>Poin</th>{data.commands.map(command => <th key={command}>{label(command)}</th>)}</tr></thead>
            <tbody>{ordered.slice(currentPage * 15, currentPage * 15 + 15).map(person => <tr key={person.id}>
              <th scope="row"><button type="button" className="pa-name" onClick={() => onSelect(person.id)}>{person.name}</button></th>
              <td>{number.format(person.done)}</td><td>{number.format(person.failed)}</td><td><strong>{number.format(person.points)}</strong></td>
              {data.commands.map(command => <td key={command}>{number.format(person.commands[command].points)}</td>)}
            </tr>)}</tbody></table>
        </div>
        {!ordered.length && <p className="mt-4">Tidak ada HD aktif.</p>}
        {lastPage > 0 && <div className="mt-3 flex items-center justify-end gap-2 text-xs"><span>Halaman {currentPage + 1} dari {lastPage + 1}</span>
          <Button size="sm" variant="outline" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Sebelumnya</Button>
          <Button size="sm" variant="outline" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>Berikutnya</Button></div>}
      </article>}
    </section>
  </>;
}

function PerformanceBars({ people, selected, average, categorised, onSelect }: { people: Person[]; selected: Command[]; average: number; categorised: boolean; onSelect: (id: string) => void }) {
  const [active, setActive] = useState('');
  const focused = people.find(person => person.id === active);
  const highest = people.reduce((max, person) => Math.max(max, person.points), 0);
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, highest / 5)));
  const step = Math.max(1, Math.ceil(highest / (5 * magnitude)) * magnitude);
  const max = 5 * step;
  if (!people.length) return <p className="py-16 text-center">Tidak ada HD aktif.</p>;
  return <>
    <div className="pa-chart">
      <div className="pa-axis" aria-hidden>{[5, 4, 3, 2, 1, 0].map(tick => <span key={tick} style={{ bottom: tick * 20 + '%' }}>{number.format(tick * step)}</span>)}</div>
      <div className="pa-chart-scroll" role="region" aria-label="Grafik poin per HD">
        <div className="pa-chart-columns">
          <div className="pa-gridlines" aria-hidden>{[0, 1, 2, 3, 4, 5].map(tick => <i key={tick} style={{ bottom: tick * 20 + '%' }} />)}
            <div className="pa-average" style={{ bottom: average / max * 100 + '%' }}><span>Rata-rata {number.format(average)}</span></div>
          </div>
          {people.map(person => <button key={person.id} type="button" className="pa-bar-button" aria-label={person.name + ', ' + number.format(person.points) + ' poin'}
            onMouseEnter={() => setActive(person.id)} onMouseLeave={() => setActive('')} onFocus={() => setActive(person.id)} onBlur={() => setActive('')}
            onClick={() => onSelect(person.id)}>
            <span className="pa-plot"><span className="pa-bar-value" style={{ bottom: person.points / max * 100 + '%' }}>{number.format(person.points)}</span>
              <span className={'pa-bar ' + (categorised ? 'pa-stacked' : '')} style={{ height: person.points / max * 100 + '%' }}>
                {categorised && selected.filter(command => person.commands[command].points > 0).map(command => <i key={command}
                  style={{ background: 'linear-gradient(0deg, ' + colors[command] + ', color-mix(in srgb, ' + colors[command] + ' 70%, white))', flexGrow: person.commands[command].points }} />)}
              </span>
            </span><span className="pa-bar-name">{person.name}</span>
          </button>)}
        </div>
      </div>
      {focused && <div className="pa-tooltip" role="status"><strong>{focused.name} · {number.format(focused.points)} poin</strong>
        {selected.map(command => <span key={command}><i style={{ background: colors[command] }} />{label(command)}<b>{number.format(focused.commands[command].points)}</b></span>)}
      </div>}
    </div>
    <div className="pa-legend">
      {categorised ? selected.map(command => <span key={command}><i style={{ background: colors[command] }} />{label(command)}</span>) : <span><i />Total Poin</span>}
      <span><i className="pa-dash" />Rata-rata ({number.format(average)})</span>
    </div>
  </>;
}

const percent = new Intl.NumberFormat('id-ID', { style: 'percent', maximumFractionDigits: 1 });

function PersonDialog({ person, data, area, onClose }: { person: Person; data: Data; area: string; onClose: () => void }) {
  const ratio = (points: number) => person.points > 0 ? points / person.points : 0;
  const initials = person.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const contributions = data.commands.map(command => ({ command, value: ratio(person.commands[command].points) }));
  const segments = contributions.map((segment, index) => ({
    ...segment, start: contributions.slice(0, index).reduce((total, part) => total + part.value, 0)
  })).filter(segment => segment.value > 0);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="pa-dialog max-w-5xl overflow-y-auto p-0">
      <div className="pa-dialog-header"><DialogTitle>Detail Performansi HD</DialogTitle>
        <Button size="icon" variant="ghost" aria-label="Tutup detail" onClick={onClose}><X aria-hidden /></Button></div>
      <div className="pa-dialog-body">
        <div className="pa-person"><span aria-hidden>{initials}</span><div><h3>{person.name}</h3>
          <DialogDescription>Periode {range(data.from, data.to)} · Modul {area}</DialogDescription></div></div>
        <div className="pa-detail-grid">
          <div className="pa-donut">
            <svg viewBox="0 0 240 240" role="img" aria-label={'Kontribusi pekerjaan ' + person.name}>
              <defs>{segments.map(({ command }) => <linearGradient id={'pa-donut-' + command} key={command} x2="1" y2="1">
                <stop stopColor={colors[command]} /><stop offset="1" stopColor={'color-mix(in srgb, ' + colors[command] + ' 72%, white)'} />
              </linearGradient>)}</defs>
              <circle cx="120" cy="120" r="89" fill="none" stroke="var(--muted)" strokeWidth="42" />
              {segments.map(({ command, start, value }) => <circle key={command} cx="120" cy="120" r="89" pathLength="100" fill="none"
                stroke={'url(#pa-donut-' + command + ')'} strokeWidth="42" strokeDasharray={value * 100 + ' 100'} strokeDashoffset={-start * 100} transform="rotate(-90 120 120)" />)}
              {segments.filter(segment => segment.value >= 0.075).map(({ command, start, value }) => {
                const angle = (start + value / 2) * Math.PI * 2 - Math.PI / 2;
                return <text key={command} x={120 + 89 * Math.cos(angle)} y={120 + 89 * Math.sin(angle)} dominantBaseline="central" textAnchor="middle">{percent.format(value)}</text>;
              })}
            </svg>
            <div className="pa-donut-total"><span>Total Poin</span><strong>{number.format(person.points)}</strong></div>
          </div>
          <div className="pa-detail-table">
            <h4>Rincian Pekerjaan</h4>
            <div className="pa-table-scroll"><table className="pa-table"><thead><tr><th>Pekerjaan</th><th>Selesai</th><th>Gagal</th><th>Poin</th><th>Kontribusi</th></tr></thead>
              <tbody>{data.commands.map(command => {
                const stats = person.commands[command];
                const isSheet = command === 'MODIFY' || command === 'DISCONNECT';
                return <tr key={command}><th scope="row"><i style={{ background: colors[command] }} />{label(command)}</th>
                  <td title={isSheet ? 'COMPWORK' : 'DONE'}>{number.format(stats.done)}
                    {!!stats.legacyDone && <span className="block text-xs text-muted-foreground">{number.format(stats.legacyDone)} dari bot lama</span>}
                  </td><td title={isSheet ? 'CANCLWORK' : 'GAGAL'}>{number.format(stats.failed)}</td>
                  <td><strong>{number.format(stats.points)}</strong></td><td>{percent.format(ratio(stats.points))}</td></tr>;
              })}</tbody></table></div>
          </div>
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}
