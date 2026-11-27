export type Kind = "R" | "C" | "L" | "V" | "I" | "D" | "Q" | "M" | "OPAMP" | "GND" | "NET" | "E" | "G" | "F" | "H" | "B" | "TF" | "SW" | "COMP";
import type { LibFile } from "./library";
export type Rot = 0 | 1 | 2 | 3;
export type Pt = { x: number; y: number };

export interface SrcParams {
  dc: string;
  ac: string;
  wave: "none" | "sin" | "pulse" | "pwl";
  pwl?: { text: string; repeat: boolean };
  sin: { off: string; amp: string; freq: string };
  pulse: { v1: string; v2: string; td: string; tr: string; tf: string; pw: string; per: string };
}

export interface Part {
  id: string;
  kind: Kind;
  name: string;
  x: number;
  y: number;
  rot: Rot;
  value: string;
  model?: string;
  src?: SrcParams;
  params?: Record<string, string>;
  lbl?: Pt;
  tol?: string;
}

export interface Wire {
  id: string;
  a: Pt;
  b: Pt;
}

export interface Probe {
  id: string;
  type: "v" | "i";
  at?: Pt;
  part?: string;
  color: string;
}

export interface TraceRow {
  id: string;
  expr: string;
  plot: number;
  color: string;
  on: boolean;
}

export interface MeasRow {
  id: string;
  expr: string;
}

export type Mode = "tran" | "ac" | "dc" | "noise";

export type StepParam = "value" | "dc" | "ac" | "amp" | "freq" | "temp";

export interface StepCfg {
  on: boolean;
  part: string;
  param: StepParam;
  mode: "lin" | "log" | "list";
  from: string;
  to: string;
  by: string;
  count: string;
  list: string;
}

export const defaultStep = (): StepCfg => ({ on: false, part: "R1", param: "value", mode: "list", from: "1k", to: "10k", by: "1k", count: "5", list: "500, 1k, 2k, 5k" });

export interface DcCfg {
  src: string;
  start: string;
  stop: string;
  step: string;
}

export const defaultDc = (): DcCfg => ({ src: "V1", start: "0", stop: "5", step: "10m" });

export interface NoiseCfg {
  out: string;
  ref: string;
  src: string;
}

export const defaultNoise = (): NoiseCfg => ({ out: "out", ref: "", src: "V1" });

export interface McCfg {
  on: boolean;
  kind: "mc" | "wc";
  runs: string;
  dist: "gauss" | "uniform";
  seed: string;
  deftol: string;
}

export const defaultMc = (): McCfg => ({ on: false, kind: "mc", runs: "50", dist: "gauss", seed: "1", deftol: "" });

export interface Analysis {
  mode: Mode;
  temp?: string;
  noise?: NoiseCfg;
  mc?: McCfg;
  tran: { tstop: string; tstep: string; tstart: string };
  ac: { fstart: string; fstop: string; ppd: string };
  dc: DcCfg;
  rows: Record<Mode, TraceRow[]>;
  meas: Record<Mode, MeasRow[]>;
  step: StepCfg;
}

export interface Doc {
  version: 1;
  meta?: { title: string; description: string; interp?: "auto" | "filter" | "loop" };
  library?: LibFile[];
  parts: Part[];
  wires: Wire[];
  probes: Probe[];
  analysis: Analysis;
}

export const G = 20;

export const TRACE_COLORS = ["#0072BD", "#D95319", "#EDB120", "#7E2F8E", "#77AC30", "#4DBEEE", "#A2142F", "#000000"];
const OLD_PALETTES = [
  ["#6c9bff", "#ffb547", "#43d6a1", "#ff6b8b", "#b48cff", "#4fd1e8", "#e8dd5a", "#ff8f5a"],
  ["#00f0ff", "#ff2bd6", "#ffe600", "#39ff88", "#ff7a1a", "#a25bff", "#ff2b55", "#7df9ff"],
];
const recolor = (c: string) => {
  for (const pal of OLD_PALETTES) {
    const i = pal.indexOf(c);
    if (i >= 0) return TRACE_COLORS[i];
  }
  return c;
};


export interface KindDef {
  label: string;
  key: string;
  prefix: string;
  pins: Pt[];
  box: [number, number, number, number];
  unit: string;
}

const TWO: Pt[] = [
  { x: 0, y: -2 },
  { x: 0, y: 2 },
];

const CTRL4: Pt[] = [
  { x: 0, y: -2 },
  { x: 0, y: 2 },
  { x: -3, y: -1 },
  { x: -3, y: 1 },
];

export const KINDS: Record<Kind, KindDef> = {
  E: { label: "Source de tension commandée en tension (E)", key: "E", prefix: "E", pins: CTRL4, box: [-3, -2, 1.2, 2], unit: "V/V" },
  G: { label: "Source de courant commandée en tension (G)", key: "", prefix: "G", pins: CTRL4, box: [-3, -2, 1.2, 2], unit: "S" },
  F: { label: "Source de courant commandée en courant (F)", key: "", prefix: "F", pins: CTRL4, box: [-3, -2, 1.2, 2], unit: "A/A" },
  H: { label: "Source de tension commandée en courant (H)", key: "", prefix: "H", pins: CTRL4, box: [-3, -2, 1.2, 2], unit: "Ω" },
  B: { label: "Source comportementale (B)", key: "B", prefix: "B", pins: TWO, box: [-1.2, -2, 1.2, 2], unit: "" },
  TF: {
    label: "Bloc de transfert H(s)",
    key: "X",
    prefix: "TF",
    pins: [
      { x: -3, y: 0 },
      { x: 3, y: 0 },
    ],
    box: [-3, -1.4, 3, 1.4],
    unit: "",
  },
  SW: { label: "Interrupteur commandé en tension", key: "S", prefix: "S", pins: CTRL4, box: [-3, -2, 1.2, 2], unit: "" },
  COMP: {
    label: "Comparateur",
    key: "K",
    prefix: "CMP",
    pins: [
      { x: -3, y: 1 },
      { x: -3, y: -1 },
      { x: 3, y: 0 },
    ],
    box: [-3, -2, 3, 2],
    unit: "",
  },
  R: { label: "Résistance", key: "R", prefix: "R", pins: TWO, box: [-0.8, -2, 0.8, 2], unit: "Ω" },
  C: { label: "Condensateur", key: "C", prefix: "C", pins: TWO, box: [-1, -2, 1, 2], unit: "F" },
  L: { label: "Inductance", key: "L", prefix: "L", pins: TWO, box: [-0.8, -2, 0.8, 2], unit: "H" },
  D: { label: "Diode", key: "D", prefix: "D", pins: TWO, box: [-0.9, -2, 0.9, 2], unit: "" },
  V: { label: "Source de tension", key: "V", prefix: "V", pins: TWO, box: [-1.2, -2, 1.2, 2], unit: "V" },
  I: { label: "Source de courant", key: "I", prefix: "I", pins: TWO, box: [-1.2, -2, 1.2, 2], unit: "A" },
  GND: { label: "Masse", key: "G", prefix: "", pins: [{ x: 0, y: 0 }], box: [-1, 0, 1, 1.4], unit: "" },
  NET: { label: "Nom de nœud", key: "N", prefix: "", pins: [{ x: 0, y: 0 }], box: [-0.2, -0.7, 3, 0.7], unit: "" },
  Q: {
    label: "Transistor bipolaire",
    key: "Q",
    prefix: "Q",
    pins: [
      { x: 0, y: -2 },
      { x: -2, y: 0 },
      { x: 0, y: 2 },
    ],
    box: [-2, -2, 0.6, 2],
    unit: "",
  },
  M: {
    label: "MOSFET",
    key: "M",
    prefix: "M",
    pins: [
      { x: 0, y: -2 },
      { x: -2, y: 0 },
      { x: 0, y: 2 },
    ],
    box: [-2, -2, 0.6, 2],
    unit: "",
  },
  OPAMP: {
    label: "Ampli-op",
    key: "U",
    prefix: "U",
    pins: [
      { x: -3, y: 1 },
      { x: -3, y: -1 },
      { x: 0, y: -2 },
      { x: 0, y: 2 },
      { x: 3, y: 0 },
    ],
    box: [-3, -2, 3, 2],
    unit: "",
  },
};

export function rotPt(p: Pt, r: Rot): Pt {
  let { x, y } = p;
  for (let i = 0; i < r; i++) [x, y] = [-y, x];
  return { x: x + 0, y: y + 0 };
}

export function pinsOf(p: Part): Pt[] {
  return KINDS[p.kind].pins.map((q) => {
    const r = rotPt(q, p.rot);
    return { x: p.x + r.x, y: p.y + r.y };
  });
}

export function netLabelLen(p: Part): number {
  return 1.1 + Math.max(1, p.name.length) * 0.42;
}

export function boxOf(p: Part): [number, number, number, number] {
  if (p.kind === "NET") {
    const L = netLabelLen(p);
    const b: [number, number, number, number] = p.rot >= 2 ? [p.x - L, p.y - 1.2, p.x + 0.2, p.y + 0.1] : [p.x - 0.2, p.y - 1.2, p.x + L, p.y + 0.1];
    if (!p.lbl) return b;
    const dx = p.lbl.x, dy = p.lbl.y;
    return [Math.min(b[0] + dx, p.x - 0.3), Math.min(b[1] + dy, p.y - 0.3), Math.max(b[2] + dx, p.x + 0.3), Math.max(b[3] + dy, p.y + 0.3)];
  }
  const [x0, y0, x1, y1] = KINDS[p.kind].box;
  const a = rotPt({ x: x0, y: y0 }, p.rot);
  const b = rotPt({ x: x1, y: y1 }, p.rot);
  return [p.x + Math.min(a.x, b.x), p.y + Math.min(a.y, b.y), p.x + Math.max(a.x, b.x), p.y + Math.max(a.y, b.y)];
}

export function defaultSrc(kind: "V" | "I"): SrcParams {
  return {
    dc: kind === "V" ? "0" : "1m",
    ac: kind === "V" ? "1" : "0",
    wave: kind === "V" ? "sin" : "none",
    sin: { off: "0", amp: "1", freq: "1k" },
    pulse: { v1: "0", v2: "5", td: "0", tr: "1n", tf: "1n", pw: "0.5m", per: "1m" },
  };
}

export function defaultValue(kind: Kind): string {
  return { R: "1k", C: "100n", L: "10u", D: "", V: "", I: "", GND: "", NET: "", Q: "", M: "", OPAMP: "", E: "10", G: "1m", F: "10", H: "1k", B: "V=V(in)*2", TF: "1/(1+s/1k)", SW: "", COMP: "" }[kind];
}

export function defaultParams(kind: Kind): Record<string, string> | undefined {
  if (kind === "SW") return { vt: "2.5", vh: "0.1", ron: "1", roff: "1meg" };
  if (kind === "COMP") return { vhi: "5", vlo: "0", hyst: "0" };
  return undefined;
}

export const uid = () => Math.random().toString(36).slice(2, 10);

export function nextName(parts: Part[], kind: Kind): string {
  if (kind === "NET") {
    const used = new Set(parts.filter((p) => p.kind === "NET").map((p) => p.name.toLowerCase()));
    for (const c of ["out", "in"]) if (!used.has(c)) return c;
    let k = 1;
    while (used.has(`net${k}`)) k++;
    return `net${k}`;
  }
  const prefix = KINDS[kind].prefix;
  if (!prefix) return "";
  let n = 1;
  const used = new Set(parts.map((p) => p.name.toUpperCase()));
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

export function exampleDoc(): Doc {
  const v: Part = { id: uid(), kind: "V", name: "V1", x: 0, y: -2, rot: 0, value: "", src: defaultSrc("V") };
  return {
    version: 1,
    parts: [
      v,
      { id: uid(), kind: "R", name: "R1", x: 4, y: -4, rot: 1, value: "1k" },
      { id: uid(), kind: "C", name: "C1", x: 8, y: -2, rot: 0, value: "100n" },
      { id: uid(), kind: "GND", name: "", x: 0, y: 0, rot: 0, value: "" },
      { id: uid(), kind: "GND", name: "", x: 8, y: 0, rot: 0, value: "" },
      { id: uid(), kind: "NET", name: "in", x: 0, y: -4, rot: 0, value: "" },
      { id: uid(), kind: "NET", name: "out", x: 8, y: -4, rot: 0, value: "" },
    ],
    wires: [
      { id: uid(), a: { x: 0, y: -4 }, b: { x: 2, y: -4 } },
      { id: uid(), a: { x: 6, y: -4 }, b: { x: 8, y: -4 } },
    ],
    probes: [
      { id: uid(), type: "v", at: { x: 0, y: -4 }, color: TRACE_COLORS[0] },
      { id: uid(), type: "v", at: { x: 8, y: -4 }, color: TRACE_COLORS[1] },
    ],
    analysis: {
      mode: "tran",
      tran: { tstop: "5m", tstep: "1u", tstart: "0" },
      ac: { fstart: "10", fstop: "1meg", ppd: "50" },
      dc: defaultDc(),
      rows: { tran: [], ac: [{ id: uid(), expr: "db(V(out)/V(in))", plot: 1, color: TRACE_COLORS[2], on: false }], dc: [], noise: [] },
      meas: {
        tran: [{ id: uid(), expr: "pp(V(out))" }, { id: uid(), expr: "freq(V(out))" }],
        ac: [{ id: uid(), expr: "bw(V(out)/V(in))" }, { id: uid(), expr: "at(ph(V(out)/V(in)), 1k)" }],
        dc: [],
        noise: [],
      },
      step: defaultStep(),
    },
  };
}

export function normalizeDoc(d: Doc): Doc {
  const a = d.analysis ?? exampleDoc().analysis;
  return {
    ...d,
    probes: (d.probes ?? []).map((p) => ({ ...p, color: recolor(p.color) })),
    wires: d.wires ?? [],
    library: d.library ?? [],
    analysis: {
      ...a,
      rows: {
        tran: (a.rows?.tran ?? []).map((r) => ({ ...r, color: recolor(r.color) })),
        ac: (a.rows?.ac ?? []).map((r) => ({ ...r, color: recolor(r.color) })),
        dc: (a.rows?.dc ?? []).map((r) => ({ ...r, color: recolor(r.color) })),
        noise: (a.rows?.noise ?? []).map((r) => ({ ...r, color: recolor(r.color) })),
      },
      meas: { tran: a.meas?.tran ?? [], ac: a.meas?.ac ?? [], dc: a.meas?.dc ?? [], noise: a.meas?.noise ?? [] },
      noise: { ...defaultNoise(), ...(a.noise ?? {}) },
      mc: { ...defaultMc(), ...(a.mc ?? {}) },
      temp: a.temp ?? "27",
      dc: { ...defaultDc(), ...(a.dc ?? {}) },
      step: { ...defaultStep(), ...(a.step ?? {}) },
    },
  };
}

export function emptyDoc(): Doc {
  const ex = exampleDoc();
  return {
    ...ex,
    meta: undefined,
    parts: [],
    wires: [],
    probes: [],
    library: [],
    analysis: { ...ex.analysis, mode: "tran", rows: { tran: [], ac: [], dc: [], noise: [] }, meas: { tran: [], ac: [], dc: [], noise: [] }, dc: defaultDc(), step: defaultStep(), noise: defaultNoise(), mc: defaultMc(), temp: "27" },
  };
}
