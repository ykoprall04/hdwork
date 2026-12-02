import { useRef } from 'react';

const minWidth = 24;
const maxWidth = 42;

export default function WorkPaneSplitter({ width, onResize, controls }: {
  width: number;
  onResize: (width: number) => void;
  controls: string;
}) {
  const drag = useRef<{ pointer: number; startX: number; startWidth: number; available: number } | null>(null);
  const resize = (value: number) => onResize(Math.min(maxWidth, Math.max(minWidth, Math.round(value))));

  return <div className="op-work-pane-splitter" role="separator" tabIndex={0} aria-orientation="vertical"
    aria-label="Atur lebar Pekerjaan Saya" aria-controls={controls}
    aria-valuemin={minWidth} aria-valuemax={maxWidth} aria-valuenow={width} aria-valuetext={width + '%'}
    title="Tarik ke kiri atau ke kanan"
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      const available = event.currentTarget.parentElement?.clientWidth;
      if (!available) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, startX: event.clientX, startWidth: width, available };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start?.pointer === event.pointerId) resize(start.startWidth + (event.clientX - start.startX) * 100 / start.available);
    }}
    onLostPointerCapture={() => { drag.current = null; }}
    onKeyDown={event => {
      switch (event.key) {
        case 'ArrowLeft': resize(width - 2); break;
        case 'ArrowRight': resize(width + 2); break;
        case 'Home': resize(minWidth); break;
        case 'End': resize(maxWidth); break;
        default: return;
      }
      event.preventDefault();
    }} />;
}
