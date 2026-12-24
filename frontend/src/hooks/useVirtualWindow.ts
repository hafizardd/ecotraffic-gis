"use client";

import { useEffect, useState, type RefObject } from "react";

export function useVirtualWindow({
  containerRef,
  itemCount,
  rowHeight,
  overscan = 8,
  threshold = 40,
}: {
  containerRef: RefObject<HTMLElement | null>;
  itemCount: number;
  rowHeight: number;
  overscan?: number;
  threshold?: number;
}) {
  const virtualized = itemCount > threshold;
  const [range, setRange] = useState({ start: 0, end: threshold });

  useEffect(() => {
    if (!virtualized) {
      return;
    }
    const scroller = containerRef.current?.closest("main");
    if (!scroller) {
      return;
    }
    const update = () => {
      const bodyTop =
        (containerRef.current?.getBoundingClientRect().top ?? 0) -
        scroller.getBoundingClientRect().top +
        scroller.scrollTop;
      const visibleTop = Math.max(0, scroller.scrollTop - bodyTop);
      const visibleBottom = visibleTop + scroller.clientHeight;
      const start = Math.max(0, Math.floor(visibleTop / rowHeight) - overscan);
      const end = Math.min(
        itemCount,
        Math.ceil(visibleBottom / rowHeight) + overscan,
      );
      setRange((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [containerRef, virtualized, itemCount, rowHeight, overscan]);

  const start = virtualized ? Math.min(range.start, itemCount) : 0;
  const end = virtualized
    ? Math.max(start, Math.min(range.end, itemCount))
    : itemCount;
  return {
    start,
    end,
    topSpace: start * rowHeight,
    bottomSpace: (itemCount - end) * rowHeight,
  };
}
