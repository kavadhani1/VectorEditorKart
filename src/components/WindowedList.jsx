/**
 * WindowedList.jsx
 * Lightweight ResizeObserver virtual-scroll container for dense lists/tables
 * (hundreds/thousands of hits, checkpoints, or restriction enzymes) at 60 FPS.
 */
import React, { useRef, useState, useEffect, useCallback } from "react";

export default function WindowedList({
  items = [],
  rowHeight = 52,
  overscan = 5,
  maxHeight = 360,
  className = "",
  style = {},
  renderItem,
  getKey,
  emptyState = null,
}) {
  const containerRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(maxHeight);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [items.length]);

  const handleScroll = useCallback((e) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  if (!items || items.length === 0) {
    return emptyState;
  }

  const safeRowHeight = Math.max(24, Number(rowHeight) || 52);
  const totalHeight = items.length * safeRowHeight;
  const visibleCount = Math.ceil(viewportHeight / safeRowHeight);
  const startIdx = Math.max(0, Math.floor(scrollTop / safeRowHeight) - overscan);
  const endIdx = Math.min(items.length, startIdx + visibleCount + overscan * 2);
  const offsetY = startIdx * safeRowHeight;
  const slice = items.slice(startIdx, endIdx);

  return (
    <div
      ref={containerRef}
      className={className}
      onScroll={handleScroll}
      style={{
        maxHeight,
        overflowY: "auto",
        position: "relative",
        ...style,
      }}
    >
      <div style={{ height: totalHeight, position: "relative", width: "100%" }}>
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            transform: `translateY(${offsetY}px)`,
            display: "flex",
            flexDirection: "column",
            gap: 6,
          }}
        >
          {slice.map((item, idx) => {
            const realIndex = startIdx + idx;
            const key = getKey ? getKey(item, realIndex) : item?.id ?? realIndex;
            return (
              <div key={key} style={{ minHeight: safeRowHeight - 6 }}>
                {renderItem(item, realIndex)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
