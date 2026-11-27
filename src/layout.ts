import { create } from "zustand";

export type Pane = string;

interface LayoutState {
  sideW: number;
  plotH: number;
  interpW: number;
  detached: Record<string, boolean>;
  set: (p: Partial<Omit<LayoutState, "set" | "setDetached">>) => void;
  setDetached: (p: Pane, v: boolean) => void;
}

const KEY = "fouspice.layout.v1";

function load(): Partial<LayoutState> {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    return {};
  }
}

const saved = load();

export const useLayout = create<LayoutState>((set) => ({
  sideW: saved.sideW ?? 340,
  plotH: saved.plotH ?? Math.round(window.innerHeight * 0.36),
  interpW: saved.interpW ?? 340,
  detached: {},
  set: (p) => set(p),
  setDetached: (p, v) => set((s) => ({ detached: { ...s.detached, [p]: v } })),
}));

useLayout.subscribe((s) => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ sideW: s.sideW, plotH: s.plotH, interpW: s.interpW }));
  } catch {
    /* ignore */
  }
});

export function dragResize(e: React.PointerEvent, axis: "x" | "y", start: number, sign: 1 | -1, min: number, max: () => number, apply: (v: number) => void) {
  e.preventDefault();
  const p0 = axis === "x" ? e.clientX : e.clientY;
  document.body.classList.add(axis === "x" ? "resizing-x" : "resizing-y");
  const move = (ev: PointerEvent) => {
    const p = axis === "x" ? ev.clientX : ev.clientY;
    apply(Math.max(min, Math.min(max(), start + sign * (p - p0))));
  };
  const up = () => {
    document.body.classList.remove("resizing-x", "resizing-y");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.dispatchEvent(new Event("resize"));
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}
