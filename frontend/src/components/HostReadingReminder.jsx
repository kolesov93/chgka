import { mediaTypeLabel } from '../uiText';

export function HostReadingReminder({ reading }) {
  if (!reading) return null;
  const { unread, pending, mediaAction } = reading;
  if (!unread.length && !pending.length) return null;
  const missing = [
    ...unread.map((section) => section.title),
    ...pending.map((item) => mediaTypeLabel(item.type) + (item.order ? ' ' + (item.order + 1) : '')),
  ];
  return (
    <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-amber-200">
      <span role="status">Не отмечено · {missing.join(', ')}</span>
      {mediaAction && (
        <button
          type="button"
          className="rounded bg-amber-300 px-2 py-1.5 font-bold text-slate-950 hover:bg-amber-200"
          onClick={mediaAction.run}
        >
          {mediaAction.label}
        </button>
      )}
    </div>
  );
}
