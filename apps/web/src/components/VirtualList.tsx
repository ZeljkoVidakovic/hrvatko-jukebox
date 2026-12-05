import { useState, type ReactNode } from 'react';

export function VirtualList<T>({
  items,
  rowHeight,
  height,
  render,
  keyOf,
}: {
  items: T[];
  rowHeight: number;
  height: number;
  render: (item: T) => ReactNode;
  keyOf: (item: T) => string | number;
}) {
  const [scrollTop, setScrollTop] = useState(0);
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 4);
  const count = Math.ceil(height / rowHeight) + 8;
  const slice = items.slice(start, start + count);
  return (
    <div
      className="overflow-auto rounded-xl border border-amber-200/15"
      style={{ height }}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
    >
      <div style={{ height: items.length * rowHeight, position: 'relative' }}>
        {slice.map((item, index) => (
          <div
            key={keyOf(item)}
            style={{ position: 'absolute', top: (start + index) * rowHeight, height: rowHeight, left: 0, right: 0 }}
            className="border-b border-amber-200/10 px-3"
          >
            {render(item)}
          </div>
        ))}
      </div>
    </div>
  );
}
