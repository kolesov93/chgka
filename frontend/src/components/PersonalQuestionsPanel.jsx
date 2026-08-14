import {
  personalParticipantLabel,
  personalQuestionAssignmentLabel,
  splitPersonalQuestions,
} from '../personalQuestions';
import { socket } from '../socket';
import { responseMessage } from '../uiText';

export function PersonalQuestionsPanel({ personalQuestions, addNotification }) {
  const { available, asked } = splitPersonalQuestions(personalQuestions);
  const participants = Array.isArray(personalQuestions?.participants)
    ? personalQuestions.participants
    : [];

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
    <section
      aria-labelledby="personal-questions-title"
      className="rounded border border-cyan-800/70 bg-cyan-950/20 p-3"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2
          id="personal-questions-title"
          className="text-[10px] font-black uppercase tracking-widest text-cyan-300"
        >
          Личные вопросы
        </h2>
        <span className="text-[10px] tabular-nums text-slate-500">
          {asked.length}/{available.length + asked.length}
        </span>
      </div>

      <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
        {available.map((question) => (
          <div
            key={question.id}
            className="rounded border border-slate-700 bg-slate-900/70 p-2"
          >
            <p className="text-xs leading-snug text-slate-100">{question.text}</p>
            {participants.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1">
                {participants.map((participant) => (
                  <button
                    key={participant.participant_id}
                    type="button"
                    onClick={() => emitAction(
                      'admin_mark_personal_question',
                      {
                        question_id: question.id,
                        participant_id: participant.participant_id,
                      },
                      'Не удалось отметить личный вопрос',
                    )}
                    className={`rounded border px-2 py-1 text-[10px] font-bold transition-colors ${
                      participant.online
                        ? 'border-cyan-800 bg-cyan-950/60 text-cyan-100 hover:border-cyan-500'
                        : 'border-slate-700 bg-slate-950 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {personalParticipantLabel(participant)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-[10px] text-slate-500">
                Нет допущенных участников
              </p>
            )}
          </div>
        ))}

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
    </section>
  );
}
