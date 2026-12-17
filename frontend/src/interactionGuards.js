export function requiresAnswerMediaConfirmation(media, phase) {
  return ['answer', 'comment', 'sources'].includes(media?.section)
    && (phase === 'QUESTION_READING' || phase === 'DISCUSSION');
}
