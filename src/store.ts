import { create } from "zustand";
import type { Batch } from "./montecarlo";
import { useView } from "./view";
import { Analysis, Doc, Kind, MeasRow, Mode, Part, Probe, Pt, Rot, TRACE_COLORS, TraceRow, Wire, defaultParams, defaultSrc, defaultValue, exampleDoc, nextName, normalizeDoc, pinsOf, uid } from "./model";
import type { SimMeta } from "./engine";
import { DEFAULT_MODEL } from "./library";
import type { PlannedMeas, PlannedTrace } from "./analysis";

export type Tool = { t: "select" } | { t: "wire" } | { t: "probe" } | { t: "place"; kind: Kind; rot: Rot };

export interface SimState {
  status: "idle" | "running" | "done" | "error";
  meta?: SimMeta;
  mode?: Mode;
  traces?: PlannedTrace[];
  meas?: PlannedMeas[];
  refs?: Record<string, string>;
  xUnit?: string;
  batch?: Batch;
  error?: string;
  warnings: string[];
  progress: number;
}

export interface CursorState {
  a: number | null;
  b: number | null;
  va: (number | null)[] | null;
  vb: (number | null)[] | null;
  trace: number;
  level: string;
  rel: "max" | "first" | "abs";
  view: [number, number] | null;
  msg: string | null;
}

const emptyCursor = (): CursorState => ({ a: null, b: null, va: null, vb: null, trace: -1, level: "-3", rel: "max", view: null, msg: null });

interface State {
  cursor: CursorState;
  setCursor: (c: Partial<CursorState>) => void;
  doc: Doc;
  past: Doc[];
  future: Doc[];
  sel: string | null;
  tool: Tool;
  sim: SimState;
  dynDC: boolean;
  op: Record<string, number> | null;
  engine: { loaded: boolean; error?: string; path?: string };
  setTool: (t: Tool) => void;
  select: (id: string | null) => void;
  multi: string[];
  setMulti: (ids: string[]) => void;
  snapshot: () => void;
  change: (fn: (d: Doc) => Doc, record?: boolean) => void;
  addPart: (kind: Kind, at: Pt, rot: Rot) => void;
  updatePart: (id: string, patch: Partial<Part>, record?: boolean) => void;
  addWires: (ws: Omit<Wire, "id">[]) => void;
  toggleProbe: (p: Omit<Probe, "id" | "color">) => void;
  deleteSel: () => void;
  rotateSel: () => void;
  setAnalysis: (a: Partial<Analysis>) => void;
  addRow: (mode: Mode, expr?: string) => void;
  updateRow: (mode: Mode, id: string, patch: Partial<TraceRow>, record?: boolean) => void;
  removeRow: (mode: Mode, id: string) => void;
  addMeas: (mode: Mode, expr?: string) => void;
  updateMeas: (mode: Mode, id: string, patch: Partial<MeasRow>, record?: boolean) => void;
  removeMeas: (mode: Mode, id: string) => void;
  undo: () => void;
  redo: () => void;
  load: (d: Doc) => void;
  setSim: (s: Partial<SimState>) => void;
  setDynDC: (b: boolean) => void;
  setOp: (o: Record<string, number> | null) => void;
  setEngine: (e: State["engine"]) => void;
}

const LS_KEY = "fouspice.doc.v1";
const HIST = 100;

function initialDoc(): Doc {
  try {
    const s = localStorage.getItem(LS_KEY);
    if (s) {
      const d = JSON.parse(s) as Doc;
      if (d && d.version === 1 && Array.isArray(d.parts)) return normalizeDoc(d);
    }
  } catch {
    /* ignore */
  }
  return exampleDoc();
}

let saveTimer: number | undefined;
function persist(d: Doc) {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(d));
    } catch {
      /* ignore */
    }
  }, 400);
}

export const useStore = create<State>((set, get) => ({
  doc: initialDoc(),
  past: [],
  future: [],
  sel: null,
  tool: { t: "select" },
  sim: { status: "idle", warnings: [], progress: 0 },
  dynDC: false,
  op: null,
  engine: { loaded: false },
  cursor: emptyCursor(),
  setCursor: (c) => set((s) => ({ cursor: { ...s.cursor, ...c } })),

  setTool: (tool) => set({ tool }),
  select: (sel) => set({ sel, multi: [] }),
  multi: [],
  setMulti: (multi) => set({ multi, sel: multi.length === 1 ? multi[0] : null }),
  snapshot: () => set((s) => ({ past: [...s.past.slice(-HIST + 1), s.doc], future: [] })),
  change: (fn, record = true) =>
    set((s) => {
      const doc = fn(s.doc);
      if (doc === s.doc) return {};
      persist(doc);
      return record ? { doc, past: [...s.past.slice(-HIST + 1), s.doc], future: [] } : { doc };
    }),

  addPart: (kind, at, rot) => {
    const d = get().doc;
    const part: Part = {
      id: uid(),
      kind,
      name: nextName(d.parts, kind),
      x: at.x,
      y: at.y,
      rot,
      value: defaultValue(kind),
      ...(kind === "V" || kind === "I" ? { src: defaultSrc(kind) } : {}),
      ...(DEFAULT_MODEL[kind] ? { model: DEFAULT_MODEL[kind] } : {}),
      ...(defaultParams(kind) ? { params: defaultParams(kind) } : {}),
    };
    get().change((doc) => ({ ...doc, parts: [...doc.parts, part] }));
  },

  updatePart: (id, patch, record = true) =>
    get().change((doc) => ({ ...doc, parts: doc.parts.map((p) => (p.id === id ? { ...p, ...patch } : p)) }), record),

  addWires: (ws) =>
    get().change((doc) => ({
      ...doc,
      wires: [...doc.wires, ...ws.filter((w) => w.a.x !== w.b.x || w.a.y !== w.b.y).map((w) => ({ ...w, id: uid() }))],
    })),

  toggleProbe: (p) =>
    get().change((doc) => {
      const same = doc.probes.find((q) =>
        p.type === "i" ? q.type === "i" && q.part === p.part : q.type === "v" && q.at && p.at && q.at.x === p.at.x && q.at.y === p.at.y,
      );
      if (same) return { ...doc, probes: doc.probes.filter((q) => q.id !== same.id) };
      const used = new Set(doc.probes.map((q) => q.color));
      const color = TRACE_COLORS.find((c) => !used.has(c)) ?? TRACE_COLORS[doc.probes.length % TRACE_COLORS.length];
      return { ...doc, probes: [...doc.probes, { ...p, id: uid(), color }] };
    }),

  deleteSel: () => {
    const ids = new Set(get().multi.length ? get().multi : get().sel ? [get().sel!] : []);
    if (!ids.size) return;
    get().change((doc) => ({
      ...doc,
      parts: doc.parts.filter((p) => !ids.has(p.id)),
      wires: doc.wires.filter((w) => !ids.has(w.id)),
      probes: doc.probes.filter((p) => !ids.has(p.id) && !(p.part && ids.has(p.part))),
    }));
    set({ sel: null, multi: [] });
  },

  rotateSel: () => {
    const id = get().sel;
    const part = get().doc.parts.find((p) => p.id === id);
    if (!part) return;
    const old = pinsOf(part);
    const rot = ((part.rot + 1) % 4) as Rot;
    const neu = pinsOf({ ...part, rot });
    get().change((doc) => ({
      ...doc,
      parts: doc.parts.map((p) => (p.id === id ? { ...p, rot } : p)),
      wires: doc.wires.map((w) => {
        let { a, b } = w;
        old.forEach((o, i) => {
          if (a.x === o.x && a.y === o.y) a = neu[i];
          if (b.x === o.x && b.y === o.y) b = neu[i];
        });
        return a === w.a && b === w.b ? w : { ...w, a, b };
      }),
    }));
  },

  setAnalysis: (a) => get().change((doc) => ({ ...doc, analysis: { ...doc.analysis, ...a } })),
  addRow: (mode, expr = "") =>
    get().change((doc) => {
      const rows = (doc.analysis.rows[mode] ?? []);
      const used = new Set([...rows.map((r) => r.color), ...doc.probes.map((p) => p.color)]);
      const color = TRACE_COLORS.find((c) => !used.has(c)) ?? TRACE_COLORS[rows.length % TRACE_COLORS.length];
      const row: TraceRow = { id: uid(), expr, plot: 1, color, on: true };
      return { ...doc, analysis: { ...doc.analysis, rows: { ...doc.analysis.rows, [mode]: [...rows, row] } } };
    }),
  updateRow: (mode, id, patch, record = true) =>
    get().change(
      (doc) => ({
        ...doc,
        analysis: { ...doc.analysis, rows: { ...doc.analysis.rows, [mode]: (doc.analysis.rows[mode] ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)) } },
      }),
      record,
    ),
  removeRow: (mode, id) =>
    get().change((doc) => ({
      ...doc,
      analysis: { ...doc.analysis, rows: { ...doc.analysis.rows, [mode]: (doc.analysis.rows[mode] ?? []).filter((r) => r.id !== id) } },
    })),
  addMeas: (mode, expr = "") =>
    get().change((doc) => ({
      ...doc,
      analysis: { ...doc.analysis, meas: { ...doc.analysis.meas, [mode]: [...(doc.analysis.meas[mode] ?? []), { id: uid(), expr }] } },
    })),
  updateMeas: (mode, id, patch, record = true) =>
    get().change(
      (doc) => ({
        ...doc,
        analysis: { ...doc.analysis, meas: { ...doc.analysis.meas, [mode]: (doc.analysis.meas[mode] ?? []).map((m) => (m.id === id ? { ...m, ...patch } : m)) } },
      }),
      record,
    ),
  removeMeas: (mode, id) =>
    get().change((doc) => ({
      ...doc,
      analysis: { ...doc.analysis, meas: { ...doc.analysis.meas, [mode]: (doc.analysis.meas[mode] ?? []).filter((m) => m.id !== id) } },
    })),

  undo: () =>
    set((s) => {
      const prev = s.past[s.past.length - 1];
      if (!prev) return {};
      persist(prev);
      return { doc: prev, past: s.past.slice(0, -1), future: [s.doc, ...s.future], sel: null };
    }),
  redo: () =>
    set((s) => {
      const next = s.future[0];
      if (!next) return {};
      persist(next);
      return { doc: next, future: s.future.slice(1), past: [...s.past, s.doc], sel: null };
    }),
  load: (raw) => {
    const d = normalizeDoc(raw);
    persist(d);
    useView.getState().setMode(d.meta?.interp ?? "auto");
    set((s) => ({ doc: d, past: [...s.past, s.doc], future: [], sel: null }));
  },
  setSim: (p) =>
    set((s) => {
      const sim = { ...s.sim, ...p };
      if (p.meta && p.meta.id !== s.sim.meta?.id) {
        const keep = s.cursor;
        const ac = p.meta.kind === "ac" || p.meta.kind === "noise";
        return { sim, cursor: { ...emptyCursor(), level: keep.level !== "-3" || ac ? keep.level : "-3", rel: ac ? "max" : keep.rel } };
      }
      return { sim };
    }),
  setDynDC: (dynDC) => set({ dynDC, op: dynDC ? get().op : null }),
  setOp: (op) => set({ op }),
  setEngine: (engine) => set({ engine }),
}));
