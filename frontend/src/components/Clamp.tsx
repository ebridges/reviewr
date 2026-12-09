import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** Long text cut to `lines` lines, with "Show more" when it's cut. Short text shows
 *  as it is, with no button. */
export function Clamp({ lines = 4, children }: { lines?: number; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setCut(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, children]);
  return (
    <div className="clamp-wrap">
      <div ref={ref} className={open ? "" : "clamp"} style={open ? undefined : { WebkitLineClamp: lines, maxHeight: `${lines * 1.5}em` }}>
        {children}
      </div>
      {(cut || open) && (
        <button type="button" className="link small" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
