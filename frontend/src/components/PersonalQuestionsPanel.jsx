import { useEffect, useState } from 'react';

import {
  personalParticipantLabel,
  personalQuestionAssignmentLabel,
  splitPersonalQuestions,
} from '../personalQuestions';
import { socket } from '../socket';
import { responseMessage } from '../uiText';

export function PersonalQuestionsPanel({ personalQuestions, addNotification }) {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedParticipantId, setSelectedParticipantId] = useState(null);
  const { available, asked } = splitPersonalQuestions(personalQuestions);
  const participants = Array.isArray(personalQuestions?.participants)
    ? personalQuestions.participants
    : [];
  const selectedParticipant = participants.find(
    (participant) => participant.participant_id === selectedParticipantId,
  ) || null;

  useEffect(() => {
    setSelectedParticipantId((current) => (
      participants.some((participant) => participant.participant_id === current)
        ? current
        : participants[0]?.participant_id || null
    ));
  }, [participants]);

  if (available.length === 0 && asked.length === 0) return null;

  const emitAction = (event, payload, fallbackMessage) => {
    socket.emit(event, payload, (response) => {
      if (!response?.ok) {
        addNotification({
          type: 'warning',
          message: responseMessage(response, fallbackMessage),
        });
      }
    });
  };

  return (
    <section className="rounded-lg border border-cyan-800/70 bg-cyan-950/20">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls="personal-questions-content"
        onClick={() => setIsOpen((current) => !current)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-xs font-bold uppercase tracking-widest text-cyan-300 hover:bg-cyan-950/30"
      >
        <span>Личные вопросы</span>
        <span className="flex items-center gap-2">
          <span className="tabular-nums text-slate-500">
            {asked.length}/{available.length + asked.length}
          </span>
          <span>{isOpen ? '▲' : '▼'}</span>
        </span>
      </button>

      {isOpen && (
        <div id="personal-questions-content" className="border-t border-cyan-900/60 p-3">
          <div className="mb-3">
            <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Кому задаём · баланс встречи
            </div>
            {participants.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {participants.map((participant) => {
                  const selected = participant.participant_id === selectedParticipantId;
                  return (
                    <button
                      key={participant.participant_id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSelectedParticipantId(participant.participant_id)}
                      className={`rounded border px-2 py-1.5 text-[10px] font-bold transition-colors ${
                        selected
                          ? 'border-cyan-300 bg-cyan-700 text-white ring-1 ring-cyan-400'
                          : participant.online
                            ? 'border-cyan-900 bg-cyan-950/60 text-cyan-100 hover:border-cyan-600'
                            : 'border-slate-700 bg-slate-950 text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      {personalParticipantLabel(participant)}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[10px] text-slate-500">Нет допущенных участников</p>
            )}
          </div>

          <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
            {available.map((question) => (
              <div
                key={question.id}
                className="flex items-start justify-between gap-2 rounded border border-slate-700 bg-slate-900/70 p-2"
              >
                <p className="min-w-0 flex-1 text-xs leading-snug text-slate-100">
                  {question.text}
                </p>
                <button
                  type="button"
                  disabled={!selectedParticipant}
                  onClick={() => {
                    if (!selectedParticipant) return;
                    emitAction(
                      'admin_mark_personal_question',
                      {
                        question_id: question.id,
                        participant_id: selectedParticipant.participant_id,
                      },
                      'Не удалось отметить личный вопрос',
                    );
                  }}
                  className="shrink-0 rounded border border-cyan-800 bg-cyan-950/60 px-2 py-1.5 text-[10px] font-bold text-cyan-100 hover:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Задать → {selectedParticipant?.name || '—'}
                </button>
              </div>
            ))}

            {available.length === 0 && (
              <p className="rounded border border-slate-800 bg-slate-950/40 p-3 text-center text-xs text-slate-500">
                Все личные вопросы отмечены
              </p>
            )}

            {asked.length > 0 && (
              <div className="border-t border-slate-700 pt-2">
                <div className="space-y-1.5 opacity-60">
                  {asked.map((question) => (
                    <div
                      key={question.id}
                      className="flex items-start justify-between gap-2 rounded border border-slate-800 bg-slate-950/60 p-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs leading-snug text-slate-300 line-through decoration-slate-600">
                          {question.text}
                        </p>
                        <p className="mt-1 text-[10px] text-cyan-300">
                          {personalQuestionAssignmentLabel(question)}
                        </p>
                      </div>
                      <input
                        type="checkbox"
                        checked
                        disabled={!question.can_unmark}
                        aria-label={`Вопрос задан: ${question.text}`}
                        title={question.can_unmark
                          ? 'Снять ошибочную отметку текущей встречи'
                          : 'Вопрос задан в прошлой обычной игре'}
                        onChange={() => {
                          if (!question.can_unmark) return;
                          emitAction(
                            'admin_unmark_personal_question',
                            { question_id: question.id },
                            'Не удалось отменить отметку',
                          );
                        }}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-cyan-500 disabled:cursor-not-allowed"
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
