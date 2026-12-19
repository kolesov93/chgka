import { useEffect, useState } from 'react';
import {
  INTRO_FALLBACK_AUTHOR_SOURCE,
  introAuthorCaption,
  introSlideLabel,
  introSlideSource,
} from '../intro';
import { authorPhotoAssetUrl } from '../mediaUrls';

export function IntroScript({ introHtml }) {
  return (
    <section
      aria-label="Текст вступления"
      data-testid="host-intro-script"
      tabIndex={0}
      className="max-h-[45dvh] w-full overflow-y-auto rounded-xl border border-slate-700 bg-slate-800 p-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-400 md:max-h-none md:flex-1 md:overscroll-contain lg:p-6"
    >
      <h2 className="mb-3 text-xs font-bold uppercase tracking-widest text-slate-400">
        Текст вступления
      </h2>
      {introHtml ? (
        <div
          className="space-y-3 break-words text-base leading-relaxed text-slate-100 [&_h1]:mb-3 [&_h1]:text-lg [&_h1]:font-bold [&_li]:ml-5 [&_li]:list-disc"
          dangerouslySetInnerHTML={{ __html: introHtml }}
        />
      ) : (
        <div className="text-sm italic text-slate-400">В паке нет intro.md</div>
      )}
    </section>
  );
}

export function IntroScreen({ intro, compact = false, onBoundaryReady }) {
  const [failedPhotoKeys, setFailedPhotoKeys] = useState([]);
  const slideIndex = intro?.slide_index;
  const authors = Array.isArray(intro?.authors) ? intro.authors : [];
  const isAuthorSlide = Number.isInteger(slideIndex) && slideIndex >= 1 && slideIndex <= 12;
  const slideSource = introSlideSource(slideIndex);
  const hasMultipleAuthors = authors.length > 1;

  useEffect(() => {
    setFailedPhotoKeys([]);
  }, [slideIndex]);

  const markPhotoFailed = (photoKey) => {
    setFailedPhotoKeys((current) => (
      current.includes(photoKey) ? current : [...current, photoKey]
    ));
  };

  const imageClass = compact
    ? 'min-h-0 h-full w-full rounded-md object-contain'
    : 'mx-auto max-h-[72vh] w-full rounded-lg object-contain';
  const authorsClass = compact
    ? 'grid h-full gap-2' : 'grid gap-2 md:gap-4';
  const captionClass = compact
    ? `mt-1 line-clamp-3 [overflow-wrap:anywhere] ${hasMultipleAuthors ? 'text-xs' : 'text-sm'}`
    : `mt-3 rounded-lg bg-slate-900/80 px-2 py-3 ${hasMultipleAuthors ? 'text-sm md:text-xl' : 'text-xl md:text-2xl'}`;

  return (
    <div
      data-testid={compact ? 'host-intro-preview' : undefined}
      className={`w-full rounded-xl border border-slate-700 bg-slate-950/40 ${compact
        ? 'h-[clamp(8rem,23dvh,21rem)] shrink-0 p-2'
        : 'p-3 shadow-2xl'}`}
    >
      {slideSource && (
        <img
          src={slideSource}
          alt={introSlideLabel(slideIndex)}
          onLoad={slideIndex === 0 ? () => onBoundaryReady?.() : undefined}
          className={imageClass}
        />
      )}
      {isAuthorSlide && authors.length > 0 && (
        <div className={`${authorsClass} ${hasMultipleAuthors ? 'grid-cols-3' : 'grid-cols-1'}`}>
          {authors.map((author) => {
            const photoKey = `${author.sector}:${author.slot}`;
            const source = author.has_photo
              && author.photo_asset_id
              && !failedPhotoKeys.includes(photoKey)
              ? authorPhotoAssetUrl(author.photo_asset_id)
              : INTRO_FALLBACK_AUTHOR_SOURCE;
            const caption = introAuthorCaption(author);

            return (
              <figure key={photoKey} className={`min-w-0 ${compact ? 'grid h-full min-h-0 grid-rows-[minmax(0,1fr)_auto]' : ''}`}>
                <img
                  src={source}
                  alt={author.name}
                  onError={() => markPhotoFailed(photoKey)}
                  className={hasMultipleAuthors && !compact
                    ? 'aspect-[4/3] max-h-[58vh] w-full rounded-lg object-contain'
                    : imageClass}
                />
                {caption && (
                  <figcaption title={compact ? caption : undefined} className={`text-center font-bold text-white ${captionClass}`}>
                    {caption}
                  </figcaption>
                )}
              </figure>
            );
          })}
        </div>
      )}
      {!slideSource && (!isAuthorSlide || authors.length === 0) && (
        <div className={`flex items-center justify-center text-red-300 ${compact ? 'h-full' : 'min-h-72'}`}>
          Слайд интро недоступен
        </div>
      )}
    </div>
  );
}
