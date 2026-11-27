import { Doc, Mode, Part } from "./model";
import { Netlist, Topology, buildNetlist, netOfPoint, spiceName } from "./netlist";

export interface PlannedTrace {
  key: string;
  expr: string;
  label: string;
  plot: number;
  color: string;
  unit: string;
  dashed?: boolean;
  rowId?: string;
  probeId?: string;
  baseKey?: string;
  step?: number;
}

export interface PlannedMeas {
  id: string;
  expr: string;
  unit: string;
}

export interface Exprs {
  traces: string[];
  meas: string[];
  refs: Record<string, string>;
}

export interface Plan {
  netlist: Netlist;
  traces: PlannedTrace[];
  meas: PlannedMeas[];
  exprs: Exprs;
  rowErrors: Record<string, string>;
}

const REF = /\b([VvIi])\s*\(([^()]*)\)/g;

function currentVec(part: Part, mode: Mode): { save: string; vec: string } | string {
  const n = part.name.toLowerCase();
  switch (part.kind) {
    case "R":
    case "C":
      if (mode === "ac") return `I(${part.name}) indisponible en AC : utilise (V(a)-V(b))/R`;
      return { save: `@${n}[i]`, vec: `@${n}[i]` };
    case "L":
    case "V":
      return { save: `i(${n})`, vec: `${n}#branch` };
    case "I":
      return { save: `@${n}[current]`, vec: `@${n}[current]` };
    case "D":
      return { save: `@${n}[id]`, vec: `@${n}[id]` };
    case "Q":
      return { save: `@${n}[ic]`, vec: `@${n}[ic]` };
    case "M":
      return { save: `@${n}[id]`, vec: `@${n}[id]` };
    case "OPAMP":
      return `I(${part.name}) : mets une sonde de courant sur la résistance de sortie`;
    case "E":
    case "H": {
      const sn = spiceName(part).toLowerCase();
      return { save: `i(${sn})`, vec: `${sn}#branch` };
    }
    case "B":
      if (/^\s*v/i.test(part.value)) {
        const sn = spiceName(part).toLowerCase();
        return { save: `i(${sn})`, vec: `${sn}#branch` };
      }
      return `I(${part.name}) : c'est la valeur de l'expression I=…`;
    default:
      return `I(${part.name}) : pas de courant pour ce composant`;
  }
}

export function resolveRefs(
  expr: string,
  doc: Doc,
  t: Topology,
  mode: Mode,
  refs: Record<string, string>,
  saves: Set<string>,
): string | null {
  for (const m of expr.matchAll(REF)) {
    const kind = m[1].toUpperCase();
    const args = m[2].split(",").map((a) => a.trim());
    if (kind === "V") {
      for (const a of args) {
        const nm = a.toLowerCase();
        if (nm === "0" || nm === "gnd") {
          refs[`V(${a.toUpperCase()})`] = "";
          continue;
        }
        if (!t.nets.has(nm)) return `Nœud inconnu « ${a} » (nomme-le avec N)`;
        refs[`V(${a.toUpperCase()})`] = nm;
        saves.add(`v(${nm})`);
      }
    } else {
      const part = doc.parts.find((p) => p.name.toLowerCase() === args[0].toLowerCase() && p.kind !== "NET" && p.kind !== "GND");
      if (!part) return `Composant inconnu « ${args[0]} »`;
      const cv = currentVec(part, mode);
      if (typeof cv === "string") return cv;
      refs[`I(${args[0].toUpperCase()})`] = cv.vec;
      saves.add(cv.save);
    }
  }
  return null;
}

export function unitOf(expr: string, mode: Mode): string {
  const e = expr.trim().toLowerCase().replace(/\s+/g, "");
  const fn = /^([a-z]+)\(/.exec(e)?.[1];
  const xUnit = mode === "ac" || mode === "noise" ? "Hz" : mode === "dc" ? "" : "s";
  if (mode === "noise" && /^(onoise|inoise)$/.test(e)) return "V/√Hz";
  if (fn === "nrms") return "V";
  switch (fn) {
    case "rise":
    case "fall":
    case "period":
    case "gd":
      return "s";
    case "freq":
    case "bw":
    case "fund":
      return "Hz";
    case "thd":
      return "%";
    case "xmax":
    case "xmin":
    case "cross":
    case "rcross":
    case "fcross":
      return xUnit;
    case "pm":
      return "°";
    case "gm":
    case "db":
      return "dB";
    case "ph":
    case "phase":
      return "°";
    case "max":
    case "min":
    case "pp":
    case "avg":
    case "rms":
    case "final":
    case "first":
    case "at":
    case "abs":
    case "mag":
    case "re":
    case "im": {
      if (!e.endsWith(")")) return "";
      const inside = e.slice(fn.length + 1, -1);
      let depth = 0;
      let cut = inside.length;
      for (let i = 0; i < inside.length; i++) {
        const c = inside[i];
        if (c === "(") depth++;
        else if (c === ")") depth--;
        else if (c === "," && depth === 0) {
          cut = i;
          break;
        }
      }
      const u = unitOf(inside.slice(0, cut), mode);
      return mode === "ac" && u === "dB" && /^v\(|^i\(/.test(inside) ? "" : u;
    }
  }
  if (/^v\([^()]*\)$/.test(e)) return mode === "ac" ? "dB" : "V";
  if (/^i\([^()]*\)$/.test(e)) return mode === "ac" ? "dB" : "A";
  if (/^v\([^()]*\)\*i\([^()]*\)$|^i\([^()]*\)\*v\([^()]*\)$/.test(e)) return "W";
  return "";
}

function probeTraces(doc: Doc, t: Topology, mode: Mode): PlannedTrace[] {
  const out: PlannedTrace[] = [];
  if (mode === "noise") return out;
  for (const p of doc.probes) {
    let ref: string | null = null;
    if (p.type === "v" && p.at) {
      const nm = netOfPoint(t, p.at);
      if (!nm || nm === "0") continue;
      ref = `V(${nm})`;
    } else if (p.type === "i" && p.part) {
      const part = doc.parts.find((q) => q.id === p.part);
      if (!part) continue;
      ref = `I(${part.name})`;
    }
    if (!ref) continue;
    if (mode !== "ac") out.push({ key: p.id, expr: ref, label: ref, plot: 1, color: p.color, unit: ref.startsWith("I") ? "A" : "V", probeId: p.id });
    else {
      out.push({ key: `${p.id}:db`, expr: `db(${ref})`, label: `dB ${ref}`, plot: 1, color: p.color, unit: "dB", probeId: p.id });
      out.push({ key: `${p.id}:ph`, expr: `ph(${ref})`, label: `∠ ${ref}`, plot: 2, color: p.color, unit: "°", dashed: true, probeId: p.id });
    }
  }
  return out;
}

export function sweepUnit(doc: Doc, mode: Mode): string {
  if (mode === "ac" || mode === "noise") return "Hz";
  if (mode === "tran") return "s";
  const src = doc.parts.find((p) => (p.kind === "V" || p.kind === "I") && p.name.toLowerCase() === doc.analysis.dc.src.trim().toLowerCase());
  return src?.kind === "I" ? "A" : "V";
}

export function plan(doc: Doc, t: Topology, mode: Mode): Plan {
  const refs: Record<string, string> = {};
  const saves = new Set<string>();
  const rowErrors: Record<string, string> = {};
  const traces: PlannedTrace[] = [];

  for (const tr of probeTraces(doc, t, mode)) {
    const err = resolveRefs(tr.expr, doc, t, mode, refs, saves);
    if (err) rowErrors[tr.probeId!] = err;
    else traces.push(tr);
  }
  const rows = doc.analysis.rows[mode] ?? [];
  if (mode === "noise" && !rows.some((r) => r.on && r.expr.trim())) {
    const src = doc.analysis.noise?.src ?? "V1";
    const isI = doc.parts.find((p) => p.name.toLowerCase() === src.toLowerCase())?.kind === "I";
    traces.push({ key: "noise:out", expr: "ONOISE", label: "Bruit en sortie", plot: 1, color: "#c00000", unit: "V/√Hz" });
    traces.push({ key: "noise:in", expr: "INOISE", label: "Bruit ramené en entrée", plot: 2, color: "#0050c8", unit: isI ? "A/√Hz" : "V/√Hz" });
  }
  for (const r of rows) {
    if (!r.on || !r.expr.trim()) continue;
    const err = resolveRefs(r.expr, doc, t, mode, refs, saves);
    if (err) {
      rowErrors[r.id] = err;
      continue;
    }
    traces.push({ key: r.id, expr: r.expr.trim(), label: r.expr.trim(), plot: r.plot, color: r.color, unit: unitOf(r.expr, mode), rowId: r.id });
  }
  const meas: PlannedMeas[] = [];
  for (const m of doc.analysis.meas[mode] ?? []) {
    if (!m.expr.trim()) continue;
    const err = resolveRefs(m.expr, doc, t, mode, refs, saves);
    if (err) {
      rowErrors[m.id] = err;
      continue;
    }
    meas.push({ id: m.id, expr: m.expr.trim(), unit: unitOf(m.expr, mode) });
  }
  const netlist = buildNetlist(doc, t, mode, [...saves]);
  if (traces.length === 0 && meas.length === 0)
    netlist.errors.push("Rien à afficher : place une sonde (P) ou ajoute une courbe dans « Courbes »");
  return { netlist, traces, meas, exprs: { traces: traces.map((x) => x.expr), meas: meas.map((x) => x.expr), refs }, rowErrors };
}

export const FUNCTIONS: [string, string][] = [
  ["V(n) · V(a,b) · I(R1)", "tension, tension différentielle, courant"],
  ["+ − * / ^ · T · F · PI · J", "opérateurs, temps, fréquence, constantes"],
  ["db() ph() mag() re() im() gd()", "AC : gain, phase, module, temps de groupe"],
  ["d() sd()", "dérivée, intégrale cumulée"],
  ["abs sqrt exp ln log sin cos", "fonctions usuelles"],
  ["max min pp avg rms final", "mesures (valeur unique)"],
  ["rise fall period freq", "mesures temporelles (10–90 %)"],
  ["at(e, x) · cross(e, niveau)", "valeur à x, premier franchissement"],
  ["xmax xmin", "abscisse du max/min"],
  ["bw pm gm", "AC : bande passante −3 dB, marges"],
  ["thd(e) · thd(e, t0) · fund(e)", "distorsion harmonique (%) et fondamentale, à partir de t0"],
  ["X", "abscisse (balayage DC : valeur de la source)"],
  ["ONOISE · INOISE", "bruit : densité en sortie / ramenée en entrée (V/√Hz)"],
  ["nrms(e) · nrms(e, f1, f2)", "bruit : RMS intégré √∫e²df (toute la plage ou f1→f2)"],
];
