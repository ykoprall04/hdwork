import {useState} from 'react';
import {Copy} from 'lucide-react';

export type BimaSnapshot = {
  state: 'unsupported' | 'unavailable' | 'empty' | 'found';
  stale: boolean;
  workorders: {number: string; status: string}[];
};

const color = (status: string) => {
  if (['COMPLETE','COMPWORK'].includes(status)) return 'text-green-700 dark:text-green-400';
  if (['VALSTART','STARTWORK','CONTWORK'].includes(status)) return 'text-orange-700 dark:text-orange-400';
  return 'text-muted-foreground';
};

export function BimaValue({snapshot}: {snapshot?: BimaSnapshot}) {
  const [copied, setCopied] = useState('');
  if (!snapshot) return <span aria-label="Di luar cakupan BIMA">—</span>;
  if (snapshot.state === 'unsupported') return <span>Format belum didukung</span>;
  if (snapshot.state === 'unavailable') return <span>Belum tersedia</span>;
  async function copy(number: string) {
    try {
      await navigator.clipboard.writeText(number);
      setCopied(number + ' tersalin');
    } catch {
      setCopied('Gagal menyalin. Nomor WO dapat dipilih.');
    }
  }
  return <div className="space-y-0.5 text-[11px] leading-tight">
    {snapshot.workorders.length === 0 && <span aria-label="Tidak ditemukan">—</span>}
    {snapshot.workorders.map(({number,status}) => <div className="flex flex-wrap items-baseline gap-x-1.5" key={number}>
      <span className="inline-flex items-center gap-1 whitespace-nowrap">
        <span className="select-text font-medium tabular-nums">{number}</span>
        <button type="button" aria-label={'Salin ' + number} title={'Salin ' + number} onClick={() => void copy(number)} className="op-bima-copy inline-flex items-center justify-center text-muted-foreground hover:text-primary"><Copy size={11} aria-hidden /></button>
      </span>
      <span className={color(status)}>{status}</span>
    </div>)}
    {snapshot.stale && <span className="block text-muted-foreground">Data lama</span>}
    <span role="status" className="sr-only">{copied}</span>
  </div>;
}
