import { Doc, Mode, Part } from "./model";
import { Plan, plan } from "./analysis";
import { Topology } from "./netlist";
import { parseSpice } from "./units";

export const MAX_RUNS = 500;
export const TOL_KINDS = ["R", "C", "L"];

export interface Batch {
  kind: "step" | "mc" | "wc";
  param?: string;
  unit?: string;
  values?: number[];
  log?: boolean;
  parts?: string[];
  tols?: number[];
  devs?: number[][];
  nominal?: (number | null)[];
  sens?: (number | null)[][];
  corners?: { meas: number; dir: "max" | "min"; run: number }[];
}

export interface BatchPlan {
  base: Plan;
  netlists: string[][];
  labels: string[];
  errors: string[];
  batch: Batch;
}

export function parseTol(s: string | undefined): number | null {
  const t = (s ?? "").trim().replace(",", ".");
  if (!t) return null;
  const pct = t.endsWith("%");
  const v = pct ? Number(t.slice(0, -1)) : parseSpice(t);
  if (v === null || !Number.isFinite(v) || v < 0) return null;
  const f = pct ? v / 100 : v;
  return f > 0 && f < 1 ? f : null;
}

export function tolerated(doc: Doc): { part: Part; tol: number; nom: number }[] {
  const def = doc.analysis.mc?.deftol;
  const out: { part: Part; tol: number; nom: number }[] = [];
  for (const p of doc.parts) {
    if (!TOL_KINDS.includes(p.kind)) continue;
    const tol = parseTol(p.tol) ?? parseTol(def);
    const nom = parseSpice(p.value);
    if (tol === null || nom === null) continue;
    out.push({ part: p, tol, nom });
  }
  return out;
}

function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const spice = (v: number) => Number(v.toPrecision(7)).toString();

function perturbed(doc: Doc, set: { part: Part; nom: number }[], devs: number[]): Doc {
  const map = new Map(set.map((s, i) => [s.part.id, s.nom * (1 + devs[i])]));
  return { ...doc, parts: doc.parts.map((p) => (map.has(p.id) ? { ...p, value: spice(map.get(p.id)!) } : p)) };
}

function netlistOf(d: Doc, t: Topology, mode: Mode): string[] {
  const lines = [...plan(d, t, mode).netlist.lines];
  if (mode === "tran") lines.splice(lines.length - 2, 0, ".options interp");
  return lines;
}

export function planMc(doc: Doc, t: Topology, mode: Mode): BatchPlan {
  const cfg = doc.analysis.mc!;
  const base = plan(doc, t, mode);
  const set = tolerated(doc);
  const errors: string[] = [];
  const runs = Math.round(parseSpice(cfg.runs) ?? 0);
  if (set.length === 0) errors.push("Monte Carlo : aucune tolérance (renseigne « Tolérance » sur R/C/L ou une tolérance par défaut)");
  if (runs < 2 || runs > MAX_RUNS) errors.push(`Monte Carlo : nombre de tirages entre 2 et ${MAX_RUNS}`);
  if (base.meas.length === 0) errors.push("Monte Carlo : ajoute au moins une mesure (panneau Courbes → Mesures)");
  const rand = rng(Math.round(parseSpice(cfg.seed) ?? 1));
  const draw = (tol: number) => {
    if (cfg.dist === "uniform") return (2 * rand() - 1) * tol;
    for (;;) {
      const u = Math.max(rand(), 1e-12);
      const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
      if (Math.abs(z) <= 3) return (z / 3) * tol;
    }
  };
  const netlists: string[][] = [];
  const labels: string[] = [];
  const devs: number[][] = [];
  if (!errors.length) {
    for (let k = 0; k < runs; k++) {
      const dv = k === 0 ? set.map(() => 0) : set.map((s) => draw(s.tol));
      devs.push(dv);
      netlists.push(netlistOf(perturbed(doc, set, dv), t, mode));
      labels.push(k === 0 ? "nominal" : `#${k}`);
    }
  }
  return { base, netlists, labels, errors, batch: { kind: "mc", parts: set.map((s) => s.part.name), tols: set.map((s) => s.tol), devs } };
}

export function planSens(doc: Doc, t: Topology, mode: Mode): BatchPlan {
  const base = plan(doc, t, mode);
  const set = tolerated(doc);
  const errors: string[] = [];
  if (set.length === 0) errors.push("Pire cas : aucune tolérance (renseigne « Tolérance » sur R/C/L ou une tolérance par défaut)");
  if (base.meas.length === 0) errors.push("Pire cas : ajoute au moins une mesure (panneau Courbes → Mesures)");
  const netlists: string[][] = [];
  const labels: string[] = [];
  if (!errors.length) {
    netlists.push(netlistOf(doc, t, mode));
    labels.push("nominal");
    set.forEach((s, i) => {
      netlists.push(netlistOf(perturbed(doc, set, set.map((_, j) => (j === i ? s.tol : 0))), t, mode));
      labels.push(`${s.part.name}+${+(s.tol * 100).toPrecision(3)}%`);
    });
  }
  return { base, netlists, labels, errors, batch: { kind: "wc", parts: set.map((s) => s.part.name), tols: set.map((s) => s.tol) } };
}

export function planCorners(doc: Doc, t: Topology, mode: Mode, nominal: (number | null)[], sens: (number | null)[][]): BatchPlan {
  const base = plan(doc, t, mode);
  const set = tolerated(doc);
  const netlists: string[][] = [netlistOf(doc, t, mode)];
  const labels: string[] = ["nominal"];
  const corners: Batch["corners"] = [];
  const seen = new Map<string, number>();
  nominal.forEach((nom, m) => {
    if (nom === null) return;
    for (const dir of ["max", "min"] as const) {
      const sg = dir === "max" ? 1 : -1;
      const dv = set.map((s, i) => {
        const d = sens[m]?.[i] ?? 0;
        return d === 0 || d === null ? 0 : Math.sign(d) * sg * s.tol;
      });
      const key = dv.join(",");
      let run = seen.get(key);
      if (run === undefined) {
        run = netlists.length;
        seen.set(key, run);
        netlists.push(netlistOf(perturbed(doc, set, dv), t, mode));
        labels.push(`${dir} m${m + 1}`);
      }
      corners.push({ meas: m, dir, run });
    }
  });
  return { base, netlists, labels, errors: [], batch: { kind: "wc", parts: set.map((s) => s.part.name), tols: set.map((s) => s.tol), nominal, sens, corners } };
}

export interface Stats {
  n: number;
  mean: number;
  sd: number;
  min: number;
  max: number;
  p1: number;
  p99: number;
}

export function stats(v: number[]): Stats | null {
  const x = v.filter(Number.isFinite).sort((a, b) => a - b);
  const n = x.length;
  if (!n) return null;
  const mean = x.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const q = (p: number) => x[Math.min(n - 1, Math.max(0, Math.round(p * (n - 1))))];
  return { n, mean, sd, min: x[0], max: x[n - 1], p1: q(0.01), p99: q(0.99) };
}

export function yieldOf(v: number[], lo: number | null, hi: number | null): number | null {
  if (lo === null && hi === null) return null;
  const x = v.filter(Number.isFinite);
  if (!x.length) return null;
  return x.filter((a) => (lo === null || a >= lo) && (hi === null || a <= hi)).length / x.length;
}
