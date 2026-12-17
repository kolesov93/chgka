import { inlineImagePreviews } from '../inlineMedia';
import { mediaTypeLabel, questionKindLabel } from '../uiText';

function QuestionSection({ section, reading, children }) {
  const { id, title, readable, media } = section;
  const current = reading.current === id;
  const read = reading.read.includes(id);
  const unread = reading.unread.includes(section);
  const complete = (!readable || read) && (read || media.length > 0)
    && media.every((item) => reading.shown.includes(item.media_ref));
  return (
    <section
      aria-current={current ? 'step' : undefined}
      className={`rounded-lg border p-3 ${current
        ? 'border-amber-300 bg-amber-950/60 ring-2 ring-amber-300'
        : 'border-slate-700 bg-slate-950/40'}`}
    >
      <div className="mb-2 flex min-h-8 flex-wrap items-center gap-2">
        <h3 className={`text-xs font-bold uppercase tracking-widest ${current ? 'text-amber-100' : 'text-slate-400'}`}>{title}</h3>
        {current && <span className="rounded bg-amber-300 px-2 py-1 text-xs font-black text-slate-950">Сейчас</span>}
        {((current && unread) || read) && (
          <button
            type="button"
            onClick={() => reading.toggleRead(id)}
            className={`ml-auto rounded px-3 py-1.5 text-sm font-bold ${read
              ? 'text-emerald-300 hover:bg-slate-700'
              : 'bg-amber-300 text-slate-950 hover:bg-amber-200'}`}
            title={read ? 'Снять отметку о прочтении' : undefined}
          >
            {read ? '✓ Прочитано' : 'Прочитал →'}
          </button>
        )}
      </div>
      <div className={complete && !current ? 'opacity-75' : undefined}>{children}</div>
      {media.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2 text-xs">
          {media.map((item, index) => {
            const done = reading.shown.includes(item.media_ref);
            return (
              <span key={item.media_ref} className={done ? 'text-emerald-300' : 'text-slate-400'}>
                {done && '✓ '}{mediaTypeLabel(item.type)}{media.length > 1 && ' ' + (index + 1)}
                {done && (item.type === 'image' ? ' показано' : ' запущено')}
              </span>
            );
          })}
        </div>
      )}
    </section>
  );
}

// The text and the sidebar consume one controller owned above their layout.
// In particular, selecting an inline thumbnail never publishes that media.
export function AdminQuestionPanel({ adminQuestion, controller, reading }) {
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
  return (
    <section aria-label="Текст вопроса" className="w-full rounded-xl border border-slate-700 bg-slate-800/70 p-4">
      <div className="mb-2 text-xs font-bold uppercase tracking-widest text-slate-400">{header}</div>
      {isBlitz && adminQuestion.round_title && (
        <div className="mb-3 text-sm text-slate-300"><span className="text-slate-500">Блиц:</span> {adminQuestion.round_title}</div>
      )}
      <h2 className="mb-2 text-lg font-bold text-white">{adminQuestion.title}</h2>
      {adminQuestion.author && <div className="mb-3 text-xs text-slate-500">Автор: {adminQuestion.author}</div>}
      <div className="flex flex-col gap-3">
        {reading.sections.map((section) => (
          <QuestionSection key={section.id} section={section} reading={reading}>
            {renderHtml(section.html, section.id)}
          </QuestionSection>
        ))}
      </div>
    </section>
  );
}
