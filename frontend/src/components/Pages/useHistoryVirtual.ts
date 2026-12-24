"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import type { RefObject } from "react";

const HISTORY_ROW_HEIGHT = 56;
const VIRTUAL_THRESHOLD = 40;

export function useHistoryVirtual(
  bodyRef: RefObject<HTMLTableSectionElement | null>,
  count: number,
) {
  const virtualized = count > VIRTUAL_THRESHOLD;
  // TanStack Virtual returns methods that React Compiler intentionally skips memoizing.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => bodyRef.current?.closest("main") ?? null,
    estimateSize: () => HISTORY_ROW_HEIGHT,
    overscan: 8,
    enabled: virtualized,
  });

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
      bottomSpace: Math.max(0, (count - end) * HISTORY_ROW_HEIGHT),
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
