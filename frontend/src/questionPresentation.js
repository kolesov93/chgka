export function visibleLeadInHtml(html, phase) {
  if (phase !== 'QUESTION_READING') return null;
  if (typeof html !== 'string' || !html.trim()) return null;
  return html;
}

// Keep the pack's HTML intact. A block consisting solely of media placeholders
// needs a broadcast, but there is no text for the host to mark as read.
function hasWords(html) {
  return Boolean(html.replace(/<[^>]*>|&nbsp;|&#160;/g, '').trim());
}

export function hostQuestionSections(question, phase) {
  if (!question) return [];
  const blitz = ['blitz', 'superblitz'].includes(question.kind);
  const firstPart = blitz && !question.part_index;
  const sections = [];
  function add(id, title, html, stage = 'reading') {
    if (!html?.trim()) return;
    sections.push({
      id, title, html, stage,
      readable: id !== 'sources' && hasWords(html),
      media: (question.media || []).filter((item) => item.section === id),
    });
  }

  if (firstPart) {
    add('round_lead_in', question.kind === 'superblitz' ? 'Подводка к суперблицу' : 'Подводка к блицу',
      visibleLeadInHtml(question.round_lead_in_html, phase));
    add('intro', 'Вступление', question.intro_html);
  }
  add('lead_in', 'Подводка', visibleLeadInHtml(question.lead_in_html, phase));
  add('question', 'Вопрос', question.question_html);
  add('answer', 'Ответ', question.answer_html, 'review');
  add('comment', 'Комментарий', question.comment_html, 'review');
  add('sources', 'Источники', question.sources_html, 'review');
  return sections;
}

export function confirmedBroadcast(media, ref) {
  if (!ref || !media?.media_id || media.presentation_kind === 'author') return null;
  if (media.type === 'image') return ref;
  // A freshly published recording is stopped at generation zero. Even after
  // a reconnect, a pause or stop after a play carries a positive generation.
  return media.playback_state === 'playing' || media.playback_generation > 0 ? ref : null;
}

export function hostReadingPlan(sections, phase, waitingForPlayer, read, shown) {
  const stage = phase === 'QUESTION_READING' ? 'reading'
    : phase === 'POST_ROUND' ? 'review' : null;
  const active = waitingForPlayer ? [] : sections.filter((section) => section.stage === stage);
  const unread = active.filter((section) => section.readable && !read.includes(section.id));
  const pending = active.flatMap((section) => section.media).filter((media) => !shown.includes(media.media_ref));
  // An unshown illustration must not prevent the host from reading on.
  const current = phase === 'DISCUSSION' ? 'question'
    : phase === 'TEAM_ANSWER' && !waitingForPlayer ? 'answer'
      : unread[0]?.id ?? pending[0]?.section;
  return { sections, current, unread, pending, read, shown };
}
