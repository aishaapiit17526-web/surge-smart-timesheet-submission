"use client";
import { useLayoutEffect, useRef } from "react";

/**
 * The soft highlight behind the selected button of a glass control (the
 * calendar bar, the commitment type buttons). Put it directly inside the
 * control: it finds the button with aria-pressed or aria-checked "true" and
 * slides there when `selected` changes. When the buttons move for another
 * reason (the bar wraps, the date gets longer) it follows without sliding.
 */
export function SlidingHighlight({ selected }: { selected: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const placed = useRef("");

  useLayoutEffect(() => {
    const mark = ref.current;
    const control = mark?.parentElement;
    if (!mark || !control) return;

    const place = (slide: boolean) => {
      const button = control.querySelector<HTMLElement>(
        ':scope > [aria-pressed="true"], :scope > [aria-checked="true"]',
      );
      if (!button) return;
      const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = button;
      const position = [
        offsetLeft,
        offsetTop,
        offsetWidth,
        offsetHeight,
      ].join();
      if (position === placed.current) return;
      // The first time it is simply there
      mark.dataset.slide = String(slide && placed.current !== "");
      placed.current = position;
      mark.style.width = `${offsetWidth}px`;
      mark.style.height = `${offsetHeight}px`;
      mark.style.transform = `translate(${offsetLeft}px, ${offsetTop}px)`;
    };

    place(true);
    const observer = new ResizeObserver(() => place(false));
    observer.observe(control);
    for (const child of control.children)
      if (child !== mark) observer.observe(child);
    return () => observer.disconnect();
  }, [selected]);

  return <span ref={ref} className="sc-highlight" aria-hidden="true" />;
}
