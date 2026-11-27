import { invoke } from "@tauri-apps/api/core";
import type { Exprs } from "./analysis";

export interface MeasOut {
  value: number | null;
  error: string | null;
}

export interface EvalOut {
  traces: (string | null)[];
  meas: MeasOut[];
}

export interface StepOut {
  label: string;
  meas: MeasOut[];
  error: string | null;
}

export interface SimMeta {
  id: number;
  eval: EvalOut;
  steps: StepOut[];
  kind: "tran" | "ac" | "op" | "dc" | "noise";
  names: string[];
  points: number;
  x_min: number;
  x_max: number;
  op: Record<string, number>;
  log: string[];
  output: string[];
  ms: number;
}

export const isFreq = (k?: string) => k === "ac" || k === "noise";

export interface Window {
  x: Float64Array;
  ys: Float32Array[];
}

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function engineStatus(): Promise<{ loaded: boolean; path?: string; error?: string }> {
  if (!inTauri) return { loaded: false, error: "Mode navigateur : lance l'app avec `npm run tauri dev`" };
  return invoke("engine_status");
}

export function runSim(netlist: string[], exprs?: Exprs): Promise<SimMeta> {
  if (!inTauri) return Promise.reject("Moteur indisponible hors de l'application");
  return invoke("run_sim", { netlist, exprs: exprs ?? null });
}

export function evalExprs(id: number, exprs: Exprs): Promise<{ names: string[]; eval: EvalOut }> {
  return invoke("eval_exprs", { id, exprs });
}

export const cancelSim = () => (inTauri ? invoke("cancel_sim") : Promise.resolve());
export const simProgress = () => (inTauri ? invoke<number>("sim_progress") : Promise.resolve(0));

export async function fetchWindow(id: number, x0: number, x1: number, buckets: number, select: number[]): Promise<Window> {
  const raw = await invoke<ArrayBuffer | Uint8Array | number[]>("fetch_window", { id, x0, x1, buckets: Math.round(buckets), select });
  const buf =
    raw instanceof ArrayBuffer
      ? raw
      : ArrayBuffer.isView(raw)
        ? raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)
        : new Uint8Array(raw as number[]).buffer;
  const dv = new DataView(buf);
  const np = dv.getUint32(0, true);
  const m = dv.getUint32(4, true);
  const x = new Float64Array(buf, 8, np);
  const ys: Float32Array[] = [];
  let off = 8 + np * 8;
  for (let i = 0; i < m; i++) {
    ys.push(new Float32Array(buf, off, np));
    off += np * 4;
  }
  return { x, ys };
}

export const cursorValues = (id: number, x: number) => invoke<(number | null)[]>("cursor_values", { id, x });

export const cursorFind = (
  id: number,
  series: number,
  kind: "level" | "max" | "min",
  level: number,
  rel: "max" | "first" | "abs",
  from: number,
  forward: boolean,
  x0: number,
  x1: number,
) => invoke<number | null>("cursor_find", { id, series, kind, level, rel, from, forward, x0, x1 });

export function runSteps(netlists: string[][], labels: string[], exprs: Exprs): Promise<SimMeta> {
  if (!inTauri) return Promise.reject("Moteur indisponible hors de l'application");
  return invoke("run_sim_steps", { netlists, labels, exprs });
}

export interface Fact {
  label: string;
  value: number | null;
  unit: string;
  x: number | null;
  hint: string | null;
}

export interface Mark {
  label: string;
  f: number;
  db: number;
  ph: number;
}

export interface Interp {
  kind: string;
  title: string;
  lines: string[];
  facts: Fact[];
  sheets: string[];
  notes: string[];
  marks: Mark[];
}

export interface Locus {
  f: number[];
  db: number[];
  ph: number[];
}

export type InterpMode = "auto" | "filter" | "loop";

export const interpret = (id: number, expr: string, refs: Record<string, string>, mode: InterpMode, unit: string, series?: number) =>
  invoke<Interp>("interpret", { id, expr, refs, mode, unit, series: series ?? null });

export const locus = (id: number, expr: string, refs: Record<string, string>) => invoke<Locus>("locus", { id, expr, refs });

export interface Harm {
  h: number;
  f: number;
  amp: number;
  dbc: number;
}

export interface Spectrum {
  f: number[];
  amp: number[];
  n: number;
  df: number;
  fs: number;
  dc: number;
  fund: number | null;
  amp1: number | null;
  thd: number | null;
  harmonics: Harm[];
  window: string;
  periods: number;
  t0: number;
  t1: number;
}

export type FftWin = "hann" | "blackman" | "flattop" | "rect";

export const fft = (id: number, expr: string, refs: Record<string, string>, t0: number, t1: number, window: FftWin) =>
  invoke<Spectrum>("fft", { id, expr, refs, t0, t1, window });
