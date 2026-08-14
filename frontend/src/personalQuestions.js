export function splitPersonalQuestions(payload) {
  const questions = Array.isArray(payload?.questions) ? payload.questions : [];
  return {
    available: questions.filter((question) => !question.asked),
    asked: questions.filter((question) => question.asked),
  };
}

export function personalParticipantLabel(participant) {
  const count = Number.isInteger(participant?.asked_count)
    ? participant.asked_count
    : 0;
  return `${participant?.name || 'Участник'} · ${count}`;
}

export function personalQuestionAssignmentLabel(question) {
  const assignment = question?.assignment;
  if (!assignment?.name) return 'Задан ранее';
  return assignment.source === 'current'
    ? `Кому: ${assignment.name}`
    : `Ранее: ${assignment.name}`;
}
