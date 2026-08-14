import { AWARD_MODE_BEST, AWARD_MODE_NONE, awardModeLabel } from '../awardVoting';
import { responseMessage } from '../uiText';


export function AwardModeControl({ mode = AWARD_MODE_BEST, socket, addNotification }) {
  const selectMode = (nextMode) => {
    socket.emit('admin_set_award_mode', { mode: nextMode }, (response) => {
      if (!response?.ok) {
        addNotification?.({
          type: 'warning',
          message: responseMessage(response, 'Не удалось изменить режим голосования'),
        });
      }
    });
  };

  return (
    <div className="rounded-lg border border-amber-800/50 bg-amber-950/20 p-3">
      <div className="mb-2 text-[10px] font-black uppercase tracking-widest text-amber-400">
        Награда после игры
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[AWARD_MODE_BEST, AWARD_MODE_NONE].map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => selectMode(value)}
            className={`rounded border px-3 py-2 text-xs font-bold transition-colors ${
              mode === value
                ? 'border-amber-400 bg-amber-700 text-white ring-1 ring-amber-400'
                : 'border-slate-600 bg-slate-900 text-slate-300 hover:border-amber-700'
            }`}
          >
            {awardModeLabel(value)}
          </button>
        ))}
      </div>
      <p className="mt-2 text-[10px] text-slate-500">
        Выбор фиксируется после запуска игры.
      </p>
    </div>
  );
}
