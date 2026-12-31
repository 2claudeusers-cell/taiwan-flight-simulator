import { useEffect, useState } from 'react';
import type { RefObject } from 'react';

/** Arrow that says more settings follow below; gone once the end of the list has been in view. */
export function ScrollHint({ list, end, what }: { list: RefObject<HTMLElement | null>; end: RefObject<HTMLElement | null>; what: string }) {
  const [more, setMore] = useState(false);

  useEffect(() => {
    // Works whether the list itself scrolls or, in narrow windows, the whole page. The margin is the start button's bar.
    const observer = new IntersectionObserver(([entry]) => setMore(!entry.isIntersecting), { rootMargin: '0px 0px -80px 0px' });
    observer.observe(end.current!);
    return () => observer.disconnect();
  }, [end]);

  const scroll = () => {
    const el = list.current!;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    if (el.scrollHeight > el.clientHeight + 2) el.scrollBy({ top: el.clientHeight * 0.75, behavior });
    else window.scrollBy({ top: window.innerHeight * 0.75, behavior });
  };

  return (
    <div className="more" hidden={!more}>
      <button type="button" onClick={scroll}>下面還有{what} <i aria-hidden="true">↓</i></button>
    </div>
  );
}
