import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { storageGet, storageSet } from "../lib";
import { PanelLeftIcon, PanelRightIcon } from "./Icons";

/** A side column you can drag wider or narrower, or fold into a rail of icons. Its
 *  width and whether it's folded are remembered per column (`key`). */
export interface Pane {
  width: number;
  collapsed: boolean;
  setWidth: (w: number) => void;
  setCollapsed: (c: boolean) => void;
  reset: () => void;
  min: number;
  max: number;
}

export function usePane(key: string, initial: number, min: number, max: number): Pane {
  const store = `reviewr:pane:${key}`;
  const saved = (() => { try { return JSON.parse(storageGet(store) ?? "null") as { w?: number; c?: boolean } | null; } catch { return null; } })();
  const clamp = (w: number) => Math.round(Math.min(max, Math.max(min, w)));
  const [width, setW] = useState(clamp(saved?.w ?? initial));
  const [collapsed, setC] = useState(!!saved?.c);
  const save = (w: number, c: boolean) => storageSet(store, JSON.stringify({ w, c }));
  return {
    width, collapsed, min, max,
    setWidth: (w) => { const n = clamp(w); setW(n); save(n, collapsed); },
    setCollapsed: (c) => { setC(c); save(width, c); },
    reset: () => { setW(initial); save(initial, collapsed); },
  };
}

/** The drag edge of a pane. `side` is where the pane sits: a left pane's edge is on its
 *  right, and dragging right widens it. Arrow keys resize too; double-click resets. */
export function PaneHandle({ pane, side, label }: { pane: Pane; side: "left" | "right"; label: string }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const sign = side === "left" ? 1 : -1;
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    start.current = { x: e.clientX, w: pane.width };
    setDragging(true);
    document.body.classList.add("resizing");
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (start.current) pane.setWidth(start.current.w + sign * (e.clientX - start.current.x));
  };
  const up = () => { start.current = null; setDragging(false); document.body.classList.remove("resizing"); };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === "ArrowLeft") { e.preventDefault(); pane.setWidth(pane.width - sign * step); }
    if (e.key === "ArrowRight") { e.preventDefault(); pane.setWidth(pane.width + sign * step); }
  };
  return (
    <div role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0}
      aria-valuemin={pane.min} aria-valuemax={pane.max} aria-valuenow={pane.width}
      title="Drag to resize · double-click to reset"
      className={`pane-handle ${side}${dragging ? " dragging" : ""}`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onDoubleClick={pane.reset} onKeyDown={key} />
  );
}

/** The button that folds a pane into its rail, or opens it again. */
export function PaneToggle({ pane, side, name }: { pane: Pane; side: "left" | "right"; name: string }) {
  const Icon = side === "left" ? PanelLeftIcon : PanelRightIcon;
  const label = pane.collapsed ? `Show ${name}` : `Hide ${name}`;
  return (
    <button type="button" className="icon-btn pane-toggle" aria-label={label} title={label} aria-expanded={!pane.collapsed}
      onClick={() => pane.setCollapsed(!pane.collapsed)}>
      <Icon size={18} />
    </button>
  );
}

/** A folded pane: its toggle on top, then one icon button per item. */
export function Rail({ label, children }: { label: string; children: ReactNode }) {
  return <nav className="rail" aria-label={label}>{children}</nav>;
}

export function RailButton({ label, current, onClick, children, badge }: {
  label: string; current?: boolean; onClick: () => void; children: ReactNode; badge?: number;
}) {
  return (
    <button type="button" className={`rail-btn${current ? " on" : ""}`} aria-label={label} title={label}
      aria-current={current ? "true" : undefined} onClick={onClick}>
      {children}
      {badge !== undefined && badge > 0 && <span className="rail-badge">{badge}</span>}
    </button>
  );
}
