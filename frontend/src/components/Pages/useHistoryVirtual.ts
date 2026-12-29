"use client";

import {
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";

export const HISTORY_ROW_HEIGHT = 56;
export const COMPACT_ROW_HEIGHT = 88;
// Below Tailwind's `md`, matching the classes in HistoryTable.
const PHONE_QUERY = "(width < 48rem)";
const VIRTUAL_THRESHOLD = 40;

function subscribeToPhone(onChange: () => void) {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Null until the page hydrates: the prerendered page can't know the width. */
export function useIsPhone(): boolean | null {
  return useSyncExternalStore(
    subscribeToPhone,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => null,
  );
}

export function useHistoryVirtual(
  containerRef: RefObject<HTMLElement | null>,
  count: number,
  rowHeight: number,
) {
  const virtualized = count > VIRTUAL_THRESHOLD;
  // TanStack Virtual returns methods that React Compiler intentionally skips memoizing.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => containerRef.current?.closest("main") ?? null,
    estimateSize: () => rowHeight,
    overscan: 8,
    enabled: virtualized,
  });

  // Rotating a phone changes the row height, so scroll back to the same record.
  const shownRowHeight = useRef(rowHeight);
  useLayoutEffect(() => {
    if (virtualized) {
      virtualizer.measure();
    }
    const table = containerRef.current;
    const main = table?.closest("main");
    if (table && main) {
      const past =
        main.getBoundingClientRect().top - table.getBoundingClientRect().top;
      if (past > 0) {
        main.scrollTop += past * (rowHeight / shownRowHeight.current - 1);
      }
    }
    shownRowHeight.current = rowHeight;
  }, [containerRef, rowHeight, virtualized, virtualizer]);

  if (!virtualized) {
    return { start: 0, end: count, topSpace: 0, bottomSpace: 0 };
  }
  const items = virtualizer.getVirtualItems();
  if (items.length === 0) {
    const end = Math.min(VIRTUAL_THRESHOLD, count);
    return {
      start: 0,
      end,
      topSpace: 0,
      bottomSpace: Math.max(0, (count - end) * rowHeight),
    };
  }
  const first = items[0];
  const last = items[items.length - 1];
  return {
    start: first.index,
    end: last.index + 1,
    topSpace: first.start,
    bottomSpace: Math.max(0, virtualizer.getTotalSize() - last.end),
  };
}
