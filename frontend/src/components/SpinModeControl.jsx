export function SpinModeControl({ socket, mode, disabled = false }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-2 text-sm text-slate-300">
      Время вращения
      <select
        className="min-w-0 grow rounded border border-slate-600 bg-slate-900 px-2 py-2 text-sm text-white disabled:opacity-50"
        value={mode ?? ''}
        disabled={disabled || !mode}
        onChange={(event) => socket.emit('admin_set_spin_mode', { mode: event.target.value })}
      >
        {!mode && <option value="">Загрузка…</option>}
        <option value="short">Короткое · 5–10 с</option>
        <option value="tv">Телевизионное · 34–42 с</option>
      </select>
    </label>
  );
}
