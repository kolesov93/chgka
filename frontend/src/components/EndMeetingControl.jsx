import { useState } from 'react';

import { canEndMeeting } from '../endMeeting';
import { socket } from '../socket';
import { responseMessage } from '../uiText';


export function EndMeetingControl({ phase, addNotification, prominent = false }) {
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (!canEndMeeting(phase)) return null;

  const finish = () => {
    setSubmitting(true);
    socket.emit('admin_end_meeting', null, (response) => {
      if (response?.ok) return;
      setSubmitting(false);
      setConfirming(false);
      addNotification?.({
        type: 'warning',
        message: responseMessage(response, 'Не удалось завершить встречу'),
      });
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className={prominent
          ? 'w-full rounded-xl border border-red-500 bg-red-700 px-4 py-3 text-sm font-black uppercase tracking-wider text-white shadow-lg transition-colors hover:bg-red-600'
          : 'w-full rounded bg-red-900 px-2 py-2 text-[10px] font-bold uppercase tracking-wider text-white transition-colors hover:bg-red-800'}
      >
        Завершить встречу
      </button>

      {confirming && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="end-meeting-title"
            className="w-full max-w-md rounded-2xl border border-red-600/70 bg-slate-900 p-6 text-center shadow-2xl"
          >
            <div className="mb-2 text-[10px] font-black uppercase tracking-[0.22em] text-red-400">
              Завершение встречи
            </div>
            <h2 id="end-meeting-title" className="text-xl font-black text-white">
              Вылогинить всех участников?
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              Игра остановится, все вкладки вернутся к формам входа. Для новой встречи
              ведущему и игрокам понадобится войти заново.
            </p>
            <div className="mt-6 grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirming(false)}
                className="rounded-lg bg-slate-700 px-4 py-3 font-bold text-slate-100 hover:bg-slate-600 disabled:opacity-50"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={finish}
                className="rounded-lg bg-red-700 px-4 py-3 font-black text-white hover:bg-red-600 disabled:opacity-50"
              >
                {submitting ? 'Завершаем…' : 'Завершить'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
