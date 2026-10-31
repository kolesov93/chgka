import { inlineImagePreviews } from '../inlineMedia';
import { visibleLeadInHtml } from '../questionPresentation';
import { questionKindLabel } from '../uiText';

function QuestionSection({ title, children, highlight = false, accentClass = '' }) {
  return (
    <section className={`rounded-lg border border-slate-700 bg-slate-950/40 p-3 ${highlight ? `ring-2 ${accentClass} border-transparent bg-slate-900/60` : ''}`}>
      <h3 className="mb-2 text-xs font-bold uppercase tracking-widest text-slate-400">{title}</h3>
      {children}
    </section>
  );
}

// The text and the sidebar consume one controller owned above their layout.
// In particular, selecting an inline thumbnail never publishes that media.
export function AdminQuestionPanel({ adminQuestion, phase, controller }) {
  if (!adminQuestion) return null;

  const isBlitz = adminQuestion.kind === 'blitz' || adminQuestion.kind === 'superblitz';
  const header = isBlitz
    ? `${questionKindLabel(adminQuestion.kind)} • Сектор ${adminQuestion.sector} • Часть ${(adminQuestion.part_index ?? 0) + 1}/3`
    : `Сектор ${adminQuestion.sector}`;
  const renderHtml = (html, section) => {
    if (!html) return null;
    return (
      <div
        className="text-sm text-slate-200 [overflow-wrap:anywhere] [&_pre]:overflow-x-auto [&_p]:mb-2 [&_ul]:list-disc [&_ul]:pl-5 [&_span.media-placeholder]:inline-block [&_span.media-placeholder]:w-10 [&_span.media-placeholder]:h-6 [&_span.media-placeholder]:rounded [&_span.media-placeholder]:bg-slate-700 [&_span.media-placeholder]:border [&_span.media-placeholder]:border-slate-500 [&_span.media-placeholder]:cursor-pointer [&_span.media-placeholder]:align-middle [&_span.media-placeholder:hover]:bg-slate-600 [&_.media-inline-preview]:inline-flex [&_.media-inline-preview]:max-w-[12rem] [&_.media-inline-preview]:min-h-12 [&_.media-inline-preview]:items-center [&_.media-inline-preview]:justify-center [&_.media-inline-preview]:overflow-hidden [&_.media-inline-preview]:rounded [&_.media-inline-preview]:border [&_.media-inline-preview]:border-slate-600 [&_.media-inline-preview]:bg-slate-900/70 [&_.media-inline-preview]:p-1 [&_.media-inline-preview]:align-middle [&_.media-inline-preview]:cursor-pointer [&_.media-inline-preview:hover]:border-yellow-500/70 [&_.media-inline-preview:hover]:bg-slate-800 [&_.media-inline-preview-image]:max-h-32 [&_.media-inline-preview-image]:max-w-full [&_.media-inline-preview-image]:object-contain [&_.media-inline-preview-fallback]:px-2 [&_.media-inline-preview-fallback]:py-3 [&_.media-inline-preview-fallback]:text-[10px] [&_.media-inline-preview-fallback]:font-bold [&_.media-inline-preview-fallback]:uppercase [&_.media-inline-preview-fallback]:tracking-wider [&_.media-inline-preview-fallback]:text-slate-400"
        onClick={(event) => {
          const element = event.target?.closest?.('.media-placeholder[data-media-ref]');
          if (element) controller.selectMedia(element.getAttribute('data-media-ref'), section);
        }}
        dangerouslySetInnerHTML={{
          __html: inlineImagePreviews(html, adminQuestion.media || [], controller.resolvedImages),
        }}
      />
    );
  };
  const roundLeadInHtml = visibleLeadInHtml(adminQuestion.round_lead_in_html, phase);
  const leadInHtml = visibleLeadInHtml(adminQuestion.lead_in_html, phase);

  return (
    <section aria-label="Текст вопроса" className="w-full rounded-xl border border-slate-700 bg-slate-800/70 p-4">
      <div className="mb-2 text-xs font-bold uppercase tracking-widest text-slate-400">{header}</div>
      {isBlitz && adminQuestion.round_title && (
        <div className="mb-3 text-sm text-slate-300"><span className="text-slate-500">Блиц:</span> {adminQuestion.round_title}</div>
      )}
      <h2 className="mb-2 text-lg font-bold text-white">{adminQuestion.title}</h2>
      {adminQuestion.author && <div className="mb-3 text-xs text-slate-500">Автор: {adminQuestion.author}</div>}
      <div className="flex flex-col gap-3">
        {isBlitz && roundLeadInHtml && <QuestionSection title="Подводка к блицу" highlight accentClass="ring-cyan-500/50">{renderHtml(roundLeadInHtml, 'round_lead_in')}</QuestionSection>}
        {isBlitz && adminQuestion.intro_html && <QuestionSection title="Вступление">{renderHtml(adminQuestion.intro_html, 'intro')}</QuestionSection>}
        {leadInHtml && <QuestionSection title="Подводка" highlight accentClass="ring-cyan-500/50">{renderHtml(leadInHtml, 'lead_in')}</QuestionSection>}
        <QuestionSection title="Вопрос" highlight={phase === 'QUESTION_READING' || phase === 'DISCUSSION'} accentClass="ring-yellow-500/60">{renderHtml(adminQuestion.question_html, 'question')}</QuestionSection>
        <QuestionSection title="Ответ" highlight={phase === 'TEAM_ANSWER' || phase === 'POST_ROUND'} accentClass="ring-green-500/60">{renderHtml(adminQuestion.answer_html, 'answer')}</QuestionSection>
        {adminQuestion.comment_html && <QuestionSection title="Комментарий">{renderHtml(adminQuestion.comment_html, 'comment')}</QuestionSection>}
        {adminQuestion.sources_html && <QuestionSection title="Источники">{renderHtml(adminQuestion.sources_html, 'sources')}</QuestionSection>}
      </div>
    </section>
  );
}
