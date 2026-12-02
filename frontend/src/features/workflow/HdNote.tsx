import { useEffect, useEffectEvent, useSyncExternalStore } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useWorkData } from './hooks';
import { request } from './api';
import { areaIncludes, ownsActiveOrder, type Work } from './model';

export type HdNoteData = { id: string; text: string; updatedBy: number | null; updatedAt: string | null };
type NoteDraft = {
  draft?: { text: string; source: HdNoteData };
  saving?: Promise<void>;
  error?: string;
  saved?: { source: HdNoteData; text: string };
};
const empty: NoteDraft = {};
const drafts = new Map<string, NoteDraft>();
const listeners = new Set<() => void>();
const read = (key: string) => drafts.get(key) ?? empty;
function update(key: string, value: NoteDraft) {
  if (Object.keys(value).length) drafts.set(key, value);
  else drafts.delete(key);
  listeners.forEach(listener => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function clearHdNoteDrafts() {
  drafts.clear();
  listeners.forEach(listener => listener());
}

function saveDraft(key: string, id: string) {
  const current = read(key);
  if (current.saving || !current.draft) return current.saving;
  const draft = current.draft;
  const saved = current.saved;
  const savedText = saved && draft.source.updatedAt === saved.source.updatedAt && draft.source.text === saved.source.text
    ? saved.text : draft.source.text;
  if (draft.text.trim() === savedText && !current.error) {
    update(key, current.saved ? { saved: current.saved } : {});
    return;
  }
  const saving = Promise.resolve().then(async () => {
    try {
      const result = await request<{ text: string }>(`/orders/${id}/hd-note`, { text: draft.text });
      const latest = read(key);
      if (latest.saving !== saving) return;
      const remaining = latest.draft === draft ? undefined : latest.draft;
      update(key, { saved: { source: draft.source, text: result.text }, ...(remaining ? { draft: remaining } : {}) });
    } catch (error) {
      const latest = read(key);
      if (latest.saving !== saving) return;
      update(key, { ...latest, saving: undefined, error: error instanceof Error ? error.message : 'Catatan belum tersimpan' });
    }
  });
  update(key, { ...current, saving, error: undefined });
  return saving;
}

export async function flushHdNoteDraft(account: string, id: string) {
  const key = `${account}:${id}`;
  while (read(key).draft) {
    await saveDraft(key, id);
    const { error } = read(key);
    if (error) throw new Error(error);
  }
}

export function HdNoteField({ id, note, editable, readError, refresh, rows = 3 }: {
  id: string; note?: HdNoteData; editable: boolean; readError: string; refresh: () => void; rows?: 1 | 2 | 3;
}) {
  const { user } = useAuth();
  const key = `${user?.id}:${id}`;
  const state = useSyncExternalStore(subscribe, () => read(key));
  const saved = state.saved;
  const waitingForRefresh = saved && (!note || note.updatedAt === saved.source.updatedAt && note.text === saved.source.text);
  const text = waitingForRefresh ? saved.text : note?.text ?? '';
  const canEdit = editable && !!note && !readError;

  useEffect(() => {
    if (!saved || waitingForRefresh || read(key).saved !== saved) return;
    const { saved: _saved, ...current } = read(key);
    update(key, current);
  }, [key, saved, waitingForRefresh]);

  async function save() {
    if (!canEdit || read(key).saving) return;
    const saving = saveDraft(key, id);
    if (saving) {
      await saving;
      if (read(key).saved && !read(key).error) refresh();
    }
  }

  const autosave = useEffectEvent(save);
  useEffect(() => {
    if (!canEdit || state.draft === undefined || state.saving || state.error) return;
    const timer = setTimeout(() => void autosave(), 700);
    return () => clearTimeout(timer);
  }, [canEdit, state.draft, state.saving, state.error]);

  const value = state.draft?.text ?? text;
  const singleLine = rows === 1;
  return <div className="op-hd-note min-w-0">
    <textarea aria-label={singleLine ? 'Catatan' : 'Catatan HD'} placeholder={singleLine ? 'CATATAN' : 'CATATAN HD'}
      rows={rows} wrap={singleLine ? 'off' : undefined} maxLength={2000}
      className={'block w-full rounded-lg border bg-background ' +
        (singleLine ? 'resize-none px-2 text-xs' : 'resize-y p-2 text-base sm:text-xs')}
      title={singleLine && value ? value : undefined} readOnly={!canEdit} value={value}
      onKeyDown={singleLine ? event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          event.currentTarget.blur();
        }
      } : undefined}
      onChange={event => {
        if (note) update(key, { ...read(key), draft: { text: event.target.value, source: note }, error: undefined });
      }}
      onBlur={() => { if (!read(key).error) void save(); }} />
    {state.saving && <p role="status" className="text-[10px] text-muted-foreground">Menyimpan…</p>}
    {!state.saving && state.error && <p role="alert" className="text-xs text-destructive">{state.error}{canEdit &&
      <> <button type="button" className="underline" onClick={() => void save()}>Coba simpan lagi</button></>}</p>}
    {readError && <p role="alert" className="text-xs text-muted-foreground">Catatan belum tersedia. <button type="button" className="underline" onClick={refresh}>Muat ulang</button></p>}
  </div>;
}

export default function HdNote({ order, verified }: { order: Work; verified: boolean }) {
  const { user } = useAuth();
  const notes = useWorkData<{ data: HdNoteData[] }>('/order-notes?ids=' + encodeURIComponent(order.id), { area: order.module });
  return <HdNoteField id={order.id} note={notes.data?.data.find(row => row.id === order.id)}
    editable={verified && ownsActiveOrder(order, user?.id)} readError={notes.error}
    rows={areaIncludes('B2C', [order.module]) ? 1 : 3} refresh={() => void notes.refresh()} />;
}
