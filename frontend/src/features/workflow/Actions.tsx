import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Menu } from '@base-ui/react/menu';
import { Ellipsis } from 'lucide-react';
import { request } from './api';
import { visibleActions, labels, type Work } from './model';
import { readDraft, saveDraft, removeDraft } from './drafts';
import { readPendingAction, savePendingAction, type ActionPayload } from './pending-action';
import { useWaitingOrders } from './WaitingOrders';
import { flushHdNoteDraft } from './HdNote';

function Confirmation({ action, ownerName, note, busy, error, change, confirm, cancel }: { action: string; ownerName: string; note: string; busy: boolean; error: string; change: (value: string) => void; confirm: () => void; cancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  const required = ['FAILED', 'ESCALATE'].includes(action);
  const label = action === 'DONE' ? 'Pesan DONE (opsional)' : action === 'FAILED' ? 'Alasan kegagalan (wajib)' : 'Pesan eskalasi (wajib)';
  return <dialog ref={dialog} aria-labelledby="action-confirm-title" onCancel={event => { event.preventDefault(); if (!busy) cancel(); }} className="op-action-confirm w-[calc(100%-2rem)] max-w-sm rounded-xl border bg-card p-6 text-foreground backdrop:bg-black/40">
    <form onSubmit={event => { event.preventDefault(); if (!busy && (!required || note.trim())) confirm(); }}>
      <h2 id="action-confirm-title" className="font-semibold">{action === 'ESCALATE' ? 'Eskalasi order' : `Konfirmasi ${labels[action]}`}</h2>
      <p className="my-3 text-sm">{action === 'TAKEOVER' ? `Ambil alih order ini dari ${ownerName || 'petugas saat ini'}?` : action === 'REOPEN' ? 'Yakin ingin membuka kembali order ini?' : action === 'ESCALATE' ? 'Alasan dicatat dan dikirim melalui Courier. Order tetap PROSES CEK.' : 'Status berubah setelah backend berhasil memproses tindakan.'}</p>
      {!['REOPEN', 'TAKEOVER'].includes(action) && <label className="op-action-fields">{label}<textarea aria-label={label} autoFocus maxLength={2000} required={required} disabled={busy} value={note} onChange={event => change(event.target.value)} /></label>}
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      <div className="mt-5 flex flex-wrap gap-2"><Button type="button" disabled={busy} variant="outline" onClick={cancel}>Batal</Button><Button type="submit" variant={action === 'FAILED' ? 'destructive' : 'default'} disabled={busy || (required && !note.trim())}>{busy ? 'Menyimpan…' : action === 'ESCALATE' ? 'Kirim Eskalasi' : action === 'TAKEOVER' ? 'Konfirmasi Ambil Alih' : action === 'REOPEN' ? labels[action] : `Konfirmasi ${labels[action]}`}</Button></div>
    </form>
  </dialog>;
}
export default function Actions({ order, refresh, compact = false, takeoverOnly = false, escalationEnabled = false, quick = false, pickSize = false }: { order: Work; refresh: () => Promise<void>; compact?: boolean; takeoverOnly?: boolean; escalationEnabled?: boolean; quick?: boolean; pickSize?: boolean }) {
  const { user } = useAuth();
  const waiting = useWaitingOrders();
  const account = String(user?.id);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(() => readPendingAction(account, order.id));
  const [draft, setDraft] = useState(() => readDraft(account, order.id));
  const [escalation, setEscalation] = useState('');
  const pending = useRef(false);
  const actions = user ? visibleActions(order, user) : [];
  const confirmationAllowed = !confirmation || actions.includes(confirmation);
  useEffect(() => {
    if (busy || confirmationAllowed) return;
    let active = true;
    void Promise.resolve().then(() => { if (active) setConfirmation(null); });
    return () => { active = false; };
  }, [busy, confirmationAllowed]);
  function change(key: 'done' | 'failed', value: string) { const next = { ...draft, [key]: value }; setDraft(next); saveDraft(account, order.id, next); }
  async function submit(body: ActionPayload) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setError(''); setNotice('');
    try {
      if (!uncertain && ['DONE', 'FAILED', 'ESCALATE'].includes(body.action)) {
        try {
          await flushHdNoteDraft(account, order.id);
        } catch (cause) {
          setError('Catatan HD belum tersimpan. ' + (cause instanceof Error ? cause.message : 'Coba lagi.'));
          return;
        }
      }
      savePendingAction(account, order.id, body);
      await request(`/orders/${order.id}/actions`, body);
      savePendingAction(account, order.id, null); setUncertain(null);
      if (['DONE', 'FAILED'].includes(body.action)) { removeDraft(order.id); setDraft({ done: '', failed: '' }); }
      if (body.action === 'ESCALATE') setEscalation('');
      setConfirmation(null);
      setNotice(body.action === 'ESCALATE' ? 'Eskalasi dicatat. Order tetap PROSES CEK; balasan masuk antrean Courier.' : 'Tindakan berhasil disimpan.');
      await Promise.allSettled([refresh(), ...(body.action === 'PICK' ? [waiting.refresh()] : [])]);
    } catch (cause) {
      if ([400, 401, 403, 404, 409].includes((cause as { status?: number }).status || 0)) { savePendingAction(account, order.id, null); setUncertain(null); }
      else { setUncertain(body); setConfirmation(null); }
      if ([401, 403, 404, 409].includes((cause as { status?: number }).status || 0)) setConfirmation(null);
      const status = (cause as { status?: number }).status || 0;
      if (status === 409) setConfirmation(null);
      setError(status === 409 ? 'Order sudah berubah atau diambil petugas lain. Daftar diperbarui; periksa pemilik terbaru.' : cause instanceof Error ? cause.message : 'Tindakan gagal'); await Promise.allSettled([refresh()]);
    } finally { pending.current = false; setBusy(false); }
  }
  const note = confirmation === 'DONE' ? draft.done : confirmation === 'FAILED' ? draft.failed : escalation;
  function act(action: string, confirmed = false) {
    if (pending.current || uncertain || !actions.includes(action) || (action === 'ESCALATE' && !escalationEnabled)) return;
    if (['DONE', 'FAILED', 'ESCALATE', 'REOPEN', 'TAKEOVER'].includes(action) && !confirmed) { setError(''); setConfirmation(action); return; }
    if (['FAILED', 'ESCALATE'].includes(action) && !note.trim()) return;
    const body: ActionPayload = { requestId: crypto.randomUUID(), version: order.version, action,
      ...(['DONE', 'FAILED', 'ESCALATE'].includes(action) ? { note: note.trim() } : {}),
      ...(['DONE', 'FAILED', 'REOPEN'].includes(action) ? { confirm: true } : {}),
    };
    void submit(body);
  }
  const quickActions = ['DONE', 'ESCALATE', 'FAILED'].filter(action => actions.includes(action));
  return <div className={compact || quick ? 'space-y-1' : 'space-y-3'}>
    {!compact && !quick && (draft.done || draft.failed) && !actions.includes('DONE') && <p role="status" className="text-xs text-muted-foreground">Pemilik atau status order telah berubah. Draft tetap lokal dan tidak dikirim otomatis.</p>}
    {quick ? quickActions.length > 0 && <Menu.Root>
      <Menu.Trigger render={<Button size="icon-sm" variant="outline" aria-label={'Aksi pekerjaan ' + (order.scIn || order.inetMasked || order.command)} />}
        disabled={busy || Boolean(uncertain)}><Ellipsis aria-hidden="true" /></Menu.Trigger>
      <Menu.Portal><Menu.Positioner align="end" sideOffset={6} collisionPadding={12} className="z-50">
        <Menu.Popup className="op-quick-actions rounded-lg border bg-card p-1 text-sm text-foreground shadow-lg">
          {quickActions.map(action => <Menu.Item key={action} className={'op-menu-item' + (action === 'FAILED' ? ' text-destructive' : '')}
            disabled={action === 'ESCALATE' && !escalationEnabled} onClick={() => act(action)}>{labels[action]}</Menu.Item>)}
        </Menu.Popup>
      </Menu.Positioner></Menu.Portal>
    </Menu.Root> : <div className="flex flex-wrap gap-2">{actions.filter(action => (!compact || !['DONE', 'FAILED', 'ESCALATE', 'REOPEN'].includes(action)) && (!takeoverOnly || action === 'TAKEOVER')).map(action => <Button key={action} className={pickSize && action === 'PICK' ? 'op-pick' : undefined} size="sm" disabled={busy || Boolean(uncertain) || (action === 'ESCALATE' && !escalationEnabled)} variant={action === 'FAILED' ? 'destructive' : action === 'ESCALATE' || action === 'REJECT_DUPLICATE' ? 'outline' : 'default'} onClick={() => act(action)}>{labels[action]}</Button>)}</div>}
    {!compact && !quick && actions.includes('ESCALATE') && !escalationEnabled && <p className="text-xs text-muted-foreground">ESKALASI memerlukan backend B2C terbaru. Tindakan belum tersedia pada server ini.</p>}
    {uncertain && <div role="alert" className="space-y-2 text-xs"><p>Hasil {labels[uncertain.action]} belum pasti. Periksa ulang dengan identitas permintaan yang sama agar tindakan tidak digandakan.</p><Button disabled={busy} variant="outline" onClick={() => void submit(uncertain)}>Periksa / ulangi {labels[uncertain.action]}</Button></div>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}
    {confirmation && <Confirmation action={confirmation} ownerName={order.ownerName||''} note={note} error={error} busy={busy || Boolean(uncertain)} change={value => confirmation === 'DONE' ? change('done', value) : confirmation === 'FAILED' ? change('failed', value) : setEscalation(value)} confirm={() => act(confirmation, true)} cancel={() => setConfirmation(null)} />}
  </div>;
}
