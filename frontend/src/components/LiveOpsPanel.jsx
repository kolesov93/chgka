import { useEffect, useId, useState } from 'react';

import {
  LIVE_OPS_PHASES,
  buildOpenRoundPayload,
  parseBoundedInteger,
} from '../liveOps';
import { socket } from '../socket';
import { phaseLabel, questionKindLabel, responseMessage } from '../uiText';
import { creditRecoveryValue } from '../gameMinutes';
import { CurrentGameModeControl } from './CurrentGameModeControl';
import { EndMeetingControl } from './EndMeetingControl';
import { GameLog } from './GameLog';

const buttonClass = 'rounded px-2 py-2 text-[10px] font-bold uppercase tracking-wider transition-colors disabled:opacity-40 disabled:cursor-not-allowed';

export function LiveOpsPanel({
  gameState,
  addNotification,
  currentGameMode,
  gameModeLoading,
  onGameModeChange,
  logs = [],
}) {
  const [isOpen, setIsOpen] = useState(false);
  const contentId = useId();
  const [znatoki, setZnatoki] = useState(String(gameState?.score?.znatoki ?? 0));
  const [tv, setTv] = useState(String(gameState?.score?.tv ?? 0));
  const [sector, setSector] = useState(String(gameState?.round?.sector ?? gameState?.current_sector ?? 1));
  const [partNumber, setPartNumber] = useState('1');
  const [customSeconds, setCustomSeconds] = useState('60');
  const [earnedMinutes, setEarnedMinutes] = useState(String(gameState?.team?.earned_minutes ?? 0));
  const [creditState, setCreditState] = useState(creditRecoveryValue(gameState?.team?.credit));

  const score = gameState?.score || { znatoki: 0, tv: 0 };
  const usedQuestions = gameState?.used_questions || [];
  const questionTypes = gameState?.question_types || [];
  const round = gameState?.round || null;
  const phase = gameState?.phase;
  const selectedSector = parseBoundedInteger(sector, 1, 13);
  const selectedKind = selectedSector === null ? null : questionTypes[selectedSector - 1];
  const selectedIsBlitz = selectedKind === 'blitz' || selectedKind === 'superblitz';

  useEffect(() => {
    setZnatoki(String(score.znatoki ?? 0));
    setTv(String(score.tv ?? 0));
  }, [score.znatoki, score.tv]);

  useEffect(() => {
    setSector(String(round?.sector ?? gameState?.current_sector ?? 1));
    setPartNumber(String((round?.part_index ?? 0) + 1));
  }, [gameState?.current_sector, round?.part_index, round?.sector]);

  useEffect(() => {
    setEarnedMinutes(String(gameState?.team?.earned_minutes ?? 0));
    setCreditState(creditRecoveryValue(gameState?.team?.credit));
  }, [
    gameState?.team?.earned_minutes,
    gameState?.team?.credit?.used,
    gameState?.team?.credit?.debt,
    gameState?.team?.credit?.repayment_scheduled,
  ]);

  const warn = (message) => {
    addNotification?.({ type: 'warning', message });
  };

  const emitRecovery = (event, payload) => {
    socket.emit(event, payload, (response) => {
      if (response?.ok === false) {
        console.warn('Операция восстановления отклонена:', response.error);
      }
      if (response && response.ok === false && !response.message) {
        warn(responseMessage(response));
      }
    });
  };

  const applyScore = () => {
    const nextZnatoki = parseBoundedInteger(znatoki, 0, 6);
    const nextTv = parseBoundedInteger(tv, 0, 6);
    if (nextZnatoki === null || nextTv === null) {
      warn('Счёт должен быть целым числом от 0 до 6');
      return;
    }
    emitRecovery('admin_set_score', { znatoki: nextZnatoki, tv: nextTv });
  };

  const toggleSector = (sectorId) => {
    const isUsed = usedQuestions.includes(sectorId);
    emitRecovery('admin_set_sector_used', { sector: sectorId, used: !isUsed });
  };

  const openRound = () => {
    const payload = buildOpenRoundPayload({
      sector,
      questionTypes,
      partNumber,
    });
    if (!payload) {
      warn('Не удалось определить сектор или часть блица');
      return;
    }
    emitRecovery('admin_open_round', payload);
  };

  const forcePhase = (nextPhase) => {
    emitRecovery('admin_force_phase', { phase: nextPhase });
  };

  const resetToIntro = () => {
    emitRecovery('admin_reset_to_intro');
  };

  const cancelSpin = () => {
    emitRecovery('admin_cancel_spin');
  };

  const setTimer = (seconds) => {
    emitRecovery('admin_set_timer', { seconds });
  };

  const applyCustomTimer = () => {
    const seconds = parseBoundedInteger(customSeconds, 1, 600);
    if (seconds === null) {
      warn('Таймер должен быть целым числом от 1 до 600 секунд');
      return;
    }
    setTimer(seconds);
  };

  const applyTeamResources = () => {
    const earned = parseBoundedInteger(earnedMinutes, 0, Number.MAX_SAFE_INTEGER);
    if (earned === null) {
      warn('Банк минут должен быть неотрицательным целым числом');
      return;
    }
    emitRecovery('admin_set_team_resources', {
      earned_minutes: earned,
      credit_state: creditState,
    });
  };

  return (
    <div className="rounded-lg border border-red-900/70 bg-red-950/20">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={contentId}
        onClick={() => setIsOpen((current) => !current)}
        className="w-full flex items-center justify-between px-3 py-2 text-xs font-bold uppercase tracking-widest text-red-300 hover:bg-red-950/30"
      >
        <span>⚠ Восстановление игры</span>
        <span aria-hidden="true">{isOpen ? '▲' : '▼'}</span>
      </button>

      {isOpen && (
        <div id={contentId} className="border-t border-red-900/60 p-3 flex min-w-0 flex-col gap-4">
          <CurrentGameModeControl
            mode={currentGameMode}
            loading={gameModeLoading}
            onModeChange={onGameModeChange}
          />

          <div>
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">Точный счёт</div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] gap-2 items-end">
              <label className="min-w-0 text-[10px] text-slate-400">
                Знатоки
                <input
                  type="number"
                  min="0"
                  max="6"
                  value={znatoki}
                  onChange={(event) => setZnatoki(event.target.value)}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                />
              </label>
              <span className="pb-1 text-slate-600">:</span>
              <label className="min-w-0 text-[10px] text-slate-400">
                Телезрители
                <input
                  type="number"
                  min="0"
                  max="6"
                  value={tv}
                  onChange={(event) => setTv(event.target.value)}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                />
              </label>
              <button type="button" onClick={applyScore} className={`${buttonClass} bg-red-800 hover:bg-red-700 text-white`}>
                Применить
              </button>
            </div>
          </div>

          <div>
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">
              Игровые минуты
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto] items-end gap-2">
              <label className="min-w-0 text-[10px] text-slate-400">
                Банк
                <input
                  type="number"
                  min="0"
                  value={earnedMinutes}
                  onChange={(event) => setEarnedMinutes(event.target.value)}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                />
              </label>
              <label className="min-w-0 text-[10px] text-slate-400">
                Кредит
                <select
                  value={creditState}
                  onChange={(event) => setCreditState(event.target.value)}
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-white"
                >
                  <option value="available">Доступен</option>
                  <option value="used">Использован, без долга</option>
                  <option value="debt">Нужно вернуть</option>
                  <option value="scheduled">Возврат назначен</option>
                </select>
              </label>
              <button
                type="button"
                onClick={applyTeamResources}
                className={`${buttonClass} bg-red-800 text-white hover:bg-red-700`}
              >
                Применить
              </button>
            </div>
          </div>

          <div>
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">
              Капитан
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1 rounded border border-slate-800 bg-slate-950/60 px-2 py-2 text-xs text-slate-300">
                {gameState?.team?.captain?.name || 'Не выбран'}
              </div>
              <button
                type="button"
                disabled={!gameState?.team?.captain}
                onClick={() => emitRecovery('admin_clear_captain')}
                className={`${buttonClass} bg-red-800 text-white hover:bg-red-700`}
              >
                Снять
              </button>
            </div>
            <div className="mt-1 text-[10px] text-slate-600">
              Выбрать или сменить капитана можно в списке участников выше.
            </div>
          </div>

          <div>
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">Сыгранные / доступные</div>
            <div className="grid grid-cols-7 gap-1">
              {Array.from({ length: 13 }, (_, index) => index + 1).map((sectorId) => {
                const isUsed = usedQuestions.includes(sectorId);
                return (
                  <button
                    type="button"
                    key={sectorId}
                    onClick={() => toggleSector(sectorId)}
                    className={`${buttonClass} ${isUsed ? 'bg-red-900 text-red-200' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'}`}
                  >
                    {sectorId}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">Открыть раунд</div>
            <div className="flex flex-wrap gap-2">
              <select
                value={sector}
                onChange={(event) => setSector(event.target.value)}
                className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
              >
                {Array.from({ length: 13 }, (_, index) => index + 1).map((sectorId) => (
                  <option key={sectorId} value={sectorId}>
                    Сектор {sectorId} — {questionKindLabel(questionTypes[sectorId - 1])}
                  </option>
                ))}
              </select>
              {selectedIsBlitz && (
                <select
                  value={partNumber}
                  onChange={(event) => setPartNumber(event.target.value)}
                  className="rounded border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white"
                >
                  {[1, 2, 3].map((part) => <option key={part} value={part}>Часть {part}</option>)}
                </select>
              )}
              <button type="button" onClick={openRound} className={`${buttonClass} bg-red-800 hover:bg-red-700 text-white`}>
                Открыть
              </button>
            </div>
          </div>

          <div>
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">Полный сброс</div>
            <button
              type="button"
              onClick={resetToIntro}
              className={`${buttonClass} w-full bg-red-800 hover:bg-red-700 text-white`}
            >
              Сбросить до интро
            </button>
          </div>

          <div>
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">
              Завершение встречи
            </div>
            <EndMeetingControl phase={phase} addNotification={addNotification} />
          </div>

          <div>
            <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">Принудительная фаза</div>
            <div className="grid grid-cols-2 gap-1">
              {LIVE_OPS_PHASES.map((nextPhase) => (
                <button
                  type="button"
                  key={nextPhase}
                  disabled={nextPhase !== 'PRE_ROUND' && !round}
                  onClick={() => forcePhase(nextPhase)}
                  className={`${buttonClass} ${phase === nextPhase ? 'bg-red-900 text-red-200' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'}`}
                >
                  {phaseLabel(nextPhase)}
                </button>
              ))}
            </div>
          </div>

          {gameState?.is_spinning && (
            <button type="button" onClick={cancelSpin} className={`${buttonClass} bg-red-700 hover:bg-red-600 text-white`}>
              Остановить зависшее вращение
            </button>
          )}

          {phase === 'DISCUSSION' && (
            <div>
              <div className="text-[10px] uppercase font-bold text-slate-500 mb-2">Таймер восстановления</div>
              <div className="flex flex-wrap gap-1 mb-2">
                {[10, 20, 60].map((seconds) => (
                  <button key={seconds} type="button" onClick={() => setTimer(seconds)} className={`${buttonClass} bg-slate-700 hover:bg-slate-600 text-white`}>
                    {seconds} с
                  </button>
                ))}
                <button type="button" onClick={() => setTimer(null)} className={`${buttonClass} bg-slate-800 hover:bg-slate-700 text-slate-300`}>
                  Остановить таймер
                </button>
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  min="1"
                  max="600"
                  value={customSeconds}
                  onChange={(event) => setCustomSeconds(event.target.value)}
                  className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                />
                <button type="button" onClick={applyCustomTimer} className={`${buttonClass} bg-slate-700 hover:bg-slate-600 text-white`}>
                  Установить
                </button>
              </div>
            </div>
          )}

          <div>
            <button
              type="button"
              disabled={!gameState?.shared_media}
              onClick={() => socket.emit('admin_hide_media')}
              className={`${buttonClass} w-full bg-slate-700 hover:bg-slate-600 text-white`}
            >
              Скрыть медиа
            </button>
          </div>

          <section aria-label="Журнал игры" className="border-t border-red-900/60 pt-3">
            <h3 className="mb-2 text-[10px] font-bold uppercase text-slate-500">Журнал игры</h3>
            <GameLog logs={logs} />
          </section>
        </div>
      )}
    </div>
  );
}
