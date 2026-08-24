export function visibleLeadInHtml(html, phase) {
  if (phase !== 'QUESTION_READING') return null;
  if (typeof html !== 'string' || !html.trim()) return null;
  return html;
}
