import { useLayoutEffect, useRef, useState } from 'react';

const EDGE_GAP = 16;
const DESKTOP_WIDTH = 1024;

// Make the aside sticky, not a child in an equally tall wrapper. Tall panels
// and narrow windows stay in normal page flow with no second scrollbar.
export function HostQuestionLayout({ children, sidebar }) {
  const sidebarRef = useRef(null);
  const [fits, setFits] = useState(false);

  useLayoutEffect(() => {
    const element = sidebarRef.current;
    if (!element) return undefined;
    const measure = () => setFits(
      window.innerWidth >= DESKTOP_WIDTH
      && element.getBoundingClientRect().height <= window.innerHeight - EDGE_GAP * 2,
    );
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  return (
    <div className="mx-auto grid w-full max-w-[1440px] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
      <main className="min-w-0" aria-label="Текст вопроса">{children}</main>
      <aside
        ref={sidebarRef}
        aria-label="Пульт ведущего"
        data-testid="host-question-sidebar"
        className="min-w-0 self-start"
        style={{ position: fits ? 'sticky' : 'static', top: fits ? EDGE_GAP : undefined }}
      >
        {sidebar}
      </aside>
    </div>
  );
}
