import { Doc, Mode, StepCfg, StepParam } from "./model";
import { Plan, PlannedTrace, plan } from "./analysis";
import { Topology } from "./netlist";
import { eng, parseSpice } from "./units";

export const MAX_STEPS = 40;

export const PARAM_LABEL: Record<StepParam, string> = {
  value: "valeur",
  dc: "DC",
  ac: "amplitude AC",
  amp: "amplitude sinus",
  freq: "fréquence sinus",
  temp: "température",
};

export const TEMP_PART = "TEMP";
const isTemp = (cfg: StepCfg) => cfg.param === "temp" || cfg.part.trim().toUpperCase() === TEMP_PART;

export function paramsFor(kind: string): StepParam[] {
  if (kind === "R" || kind === "C" || kind === "L") return ["value"];
  if (kind === "V" || kind === "I") return ["dc", "ac", "amp", "freq"];
  return [];
}

export function stepValues(cfg: StepCfg): { values: number[]; error?: string } {
  const p = (s: string) => parseSpice(s);
  if (cfg.mode === "list") {
    const vals = cfg.list
      .split(/[,;\s]+/)
      .filter(Boolean)
      .map(p);
    if (vals.some((v) => v === null)) return { values: [], error: "Liste invalide (ex. 1k, 2.2k, 4.7k)" };
    return { values: (vals as number[]).slice(0, MAX_STEPS) };
  }
  const a = p(cfg.from);
  const b = p(cfg.to);
  if (a === null || b === null) return { values: [], error: "Début/fin invalides" };
  if (cfg.mode === "lin") {
    const d = p(cfg.by);
    if (d === null || d === 0 || Math.sign(d) !== Math.sign(b - a || d)) return { values: [], error: "Pas invalide" };
    const out: number[] = [];
    for (let v = a, k = 0; (d > 0 ? v <= b * (1 + 1e-9) : v >= b * (1 - 1e-9)) && k < MAX_STEPS; v = a + ++k * d) out.push(v);
    return { values: out };
  }
  const n = Math.round(p(cfg.count) ?? 0);
  if (a <= 0 || b <= 0 || n < 2) return { values: [], error: "Log : début/fin > 0 et au moins 2 points" };
  const k = Math.min(n, MAX_STEPS);
  return { values: Array.from({ length: k }, (_, i) => a * Math.pow(b / a, i / (k - 1))) };
}

const spice = (v: number) => Number(v.toPrecision(6)).toString();

export function applyStep(doc: Doc, cfg: StepCfg, v: number): Doc | string {
  if (isTemp(cfg)) return { ...doc, analysis: { ...doc.analysis, temp: spice(v) } };
  const part = doc.parts.find((p) => p.name.toLowerCase() === cfg.part.trim().toLowerCase());
  if (!part) return `Composant « ${cfg.part} » introuvable`;
  if (!paramsFor(part.kind).includes(cfg.param)) return `${part.name} n'a pas de paramètre « ${PARAM_LABEL[cfg.param]} »`;
  const val = spice(v);
  const parts = doc.parts.map((p) => {
    if (p.id !== part.id) return p;
    if (cfg.param === "value") return { ...p, value: val };
    const src = { ...p.src! };
    if (cfg.param === "dc") src.dc = val;
    else if (cfg.param === "ac") src.ac = val;
    else if (cfg.param === "amp") src.sin = { ...src.sin, amp: val };
    else src.sin = { ...src.sin, freq: val };
    if (cfg.param === "amp" || cfg.param === "freq") src.wave = "sin";
    return { ...p, src };
  });
  return { ...doc, parts };
}

export function stepUnit(doc: Doc, cfg: StepCfg): string {
  if (isTemp(cfg)) return "°C";
  const part = doc.parts.find((p) => p.name.toLowerCase() === cfg.part.trim().toLowerCase());
  if (!part) return "";
  if (cfg.param === "freq") return "Hz";
  if (cfg.param === "value") return { R: "Ω", C: "F", L: "H" }[part.kind as "R" | "C" | "L"] ?? "";
  return part.kind === "V" ? "V" : "A";
}

export interface StepPlan {
  base: Plan;
  netlists: string[][];
  labels: string[];
  errors: string[];
}

export function planSteps(doc: Doc, t: Topology, mode: Mode): StepPlan {
  const cfg = doc.analysis.step;
  const base = plan(doc, t, mode);
  const { values, error } = stepValues(cfg);
  const errors = error ? [error] : [];
  if (!error && values.length === 0) errors.push("Aucune valeur à balayer");
  const unit = stepUnit(doc, cfg);
  const netlists: string[][] = [];
  const labels: string[] = [];
  for (const v of values) {
    const d = applyStep(doc, cfg, v);
    if (typeof d === "string") {
      errors.push(d);
      break;
    }
    const pl = plan(d, t, mode);
    const lines = [...pl.netlist.lines];
    if (mode === "tran") lines.splice(lines.length - 2, 0, ".options interp");
    netlists.push(lines);
    labels.push(`${isTemp(cfg) ? "T" : cfg.part}=${eng(v, unit, 3).replace(/\s/g, "").replace(/(\.\d*?[1-9])0+(?=\D*$)|\.0+(?=\D*$)/, "$1")}`);
  }
  return { base, netlists, labels, errors };
}

function shade(hex: string, k: number, n: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const f = n <= 1 ? 0 : (k / (n - 1)) * 0.75 - 0.25;
  const mix = (c: number) => Math.round(f >= 0 ? c + (255 - c) * f : c * (1 + f));
  return `#${[mix(r), mix(g), mix(b)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

export function expandTraces(traces: PlannedTrace[], labels: string[], cloud = false): PlannedTrace[] {
  const out: PlannedTrace[] = [];
  const alpha = Math.round(Math.max(0.12, Math.min(0.6, 6 / labels.length)) * 255).toString(16).padStart(2, "0");
  labels.forEach((lab, k) => {
    for (const t of traces) out.push({ ...t, key: `${t.key}#${k}`, label: `${t.label} · ${lab}`, color: cloud ? (k === 0 ? t.color : `${t.color}${alpha}`) : shade(t.color, k, labels.length), baseKey: t.key, step: k });
  });
  return out;
}
