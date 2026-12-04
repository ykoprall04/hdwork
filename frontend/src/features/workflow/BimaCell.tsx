import {minutesSince} from './model';

export type BimaSnapshot = {
  state: 'unsupported' | 'unavailable' | 'empty' | 'found';
  stale: boolean;
  workorders: {number: string; status: string; change?: {from: string; at: number}}[];
};

const green = 'text-green-700 dark:text-green-400';
const orange = 'text-orange-700 dark:text-orange-400';
const red = 'text-red-700 dark:text-red-400';
const blue = 'text-blue-700 dark:text-blue-300';
const gray = 'text-muted-foreground';
const changedAt = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Jakarta'
});

function color(status: string) {
  if (['COMPLETE','COMPWORK'].includes(status)) return green;
  if (['VALSTART','STARTWORK','CONTWORK'].includes(status)) return orange;
  if (['WORKFAIL','INSCOMP'].includes(status)) return red;
  return gray;
}

const messages = {
  CONNECTED: ['BIMA terhubung', green],
  SYNCING: ['BIMA sedang sinkronisasi…', blue],
  LOGIN_REQUIRED: ['BIMA perlu login ulang', orange],
  FAILED: ['BIMA mengalami gangguan · Perlu pengecekan Admin', red],
  ACCESS_DENIED: ['BIMA akses ditolak · Perlu pengecekan Admin', red],
  OUTSIDE_HOURS: ['BIMA di luar jam operasional', gray],
  DISABLED: ['BIMA nonaktif', gray],
  NO_VALID_IDENTIFIERS: ['BIMA · Tidak ada identifier valid', gray],
  NOT_SYNCED: ['BIMA belum melakukan sinkronisasi', gray]
} as const;

export type BimaStatus = {state: keyof typeof messages; completedAt: number | null};

export function BimaConnection({status, now}: {status: BimaStatus; now: number}) {
  const [label, tone] = messages[status.state];
  return <span className={tone} role="status">{label}
    {status.state === 'CONNECTED' && status.completedAt != null && ' · Sinkronisasi ' +
      minutesSince(new Date(status.completedAt).toISOString(), now) + ' lalu'}
  </span>;
}

export function BimaValue({snapshot, now}: {snapshot?: BimaSnapshot; now: number}) {
  if (!snapshot) return <span aria-label="Di luar cakupan BIMA">—</span>;
  if (snapshot.state === 'unsupported') return <span>Format belum didukung</span>;
  if (snapshot.state === 'unavailable') return <span>Belum tersedia</span>;

  return <div className="space-y-0.5 text-[11px] leading-tight">
    {snapshot.workorders.length === 0 && <span aria-label="Tidak ditemukan">—</span>}
    {snapshot.workorders.map(({number,status,change}) => {
      const recent = change && now >= change.at && now - change.at < 10 * 60_000;
      const title = recent ? `Sebelumnya ${change.from} · ${changedAt.format(change.at)} WIB` : undefined;
      return <div className="op-bima-workorder" key={number}>
        <span className="op-bima-text select-text tabular-nums" title={number}>{number}</span>
        <span className="flex min-w-0 items-baseline gap-0.5">
          <span className={'op-bima-text ' + color(status)} title={status}>{status}</span>
          <span className={'w-2.5 shrink-0 ' + blue} title={title} aria-label={title}>{recent ? '↻' : null}</span>
        </span>
      </div>;
    })}
    {snapshot.stale && <span className="block text-[10px] text-muted-foreground">Data lama</span>}
  </div>;
}
