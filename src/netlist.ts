import { Doc, Part, Pt, defaultParams, pinsOf } from "./model";
import { modelText, resolveModel } from "./library";
import { parseSpice, validValue } from "./units";
import { parsePwl, pwlSpice } from "./pwl";
import { realize } from "./laplace";

const key = (p: Pt) => `${p.x},${p.y}`;

class UF {
  parent = new Map<string, string>();
  find(a: string): string {
    if (!this.parent.has(a)) {
      this.parent.set(a, a);
      return a;
    }
    let r = a;
    while (this.parent.get(r) !== r) r = this.parent.get(r)!;
    let c = a;
    while (c !== r) {
      const n = this.parent.get(c)!;
      this.parent.set(c, r);
      c = n;
    }
    return r;
  }
  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function onSegment(p: Pt, a: Pt, b: Pt): boolean {
  if (a.x === b.x && p.x === a.x) return p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y);
  if (a.y === b.y && p.y === a.y) return p.x > Math.min(a.x, b.x) && p.x < Math.max(a.x, b.x);
  return false;
}

export const PIN_NAMES: Partial<Record<string, string[]>> = {
  D: ["anode", "cathode"],
  V: ["+", "−"],
  I: ["+", "−"],
  Q: ["C", "B", "E"],
  M: ["D", "G", "S"],
  OPAMP: ["+", "−", "V+", "V−", "sortie"],
  E: ["sortie +", "sortie −", "commande +", "commande −"],
  G: ["sortie +", "sortie −", "commande +", "commande −"],
  F: ["sortie +", "sortie −", "mesure +", "mesure −"],
  H: ["sortie +", "sortie −", "mesure +", "mesure −"],
  SW: ["contact +", "contact −", "commande +", "commande −"],
  B: ["+", "−"],
  TF: ["entrée", "sortie"],
  COMP: ["+", "−", "sortie"],
};

export interface Topology {
  netAt: Map<string, string>;
  pinNets: Map<string, string[]>;
  netPos: Map<string, Pt>;
  junctions: Pt[];
  nets: Set<string>;
  floating: Set<string>;
  warnings: string[];
  errors: string[];
}

export function topology(doc: Doc): Topology {
  const uf = new UF();
  const points: Pt[] = [];
  const seen = new Set<string>();
  const add = (p: Pt) => {
    const k = key(p);
    if (!seen.has(k)) {
      seen.add(k);
      points.push(p);
    }
    uf.find(k);
  };
  const degree = new Map<string, number>();
  const bump = (p: Pt) => degree.set(key(p), (degree.get(key(p)) ?? 0) + 1);

  const netPins = new Set<string>();
  for (const part of doc.parts)
    for (const p of pinsOf(part)) {
      add(p);
      if (part.kind === "NET") netPins.add(key(p));
      else bump(p);
    }
  for (const w of doc.wires) {
    add(w.a);
    add(w.b);
    bump(w.a);
    bump(w.b);
    uf.union(key(w.a), key(w.b));
  }
  for (const w of doc.wires)
    for (const p of points)
      if (onSegment(p, w.a, w.b)) {
        uf.union(key(p), key(w.a));
        if (!netPins.has(key(p)) || (degree.get(key(p)) ?? 0) > 0) {
          bump(p);
          bump(p);
        }
      }

  const warnings: string[] = [];
  const errors: string[] = [];
  const labelFirst = new Map<string, string>();
  for (const part of doc.parts) {
    if (part.kind !== "NET") continue;
    const nm = part.name.trim().toLowerCase();
    if (!/^[a-z_][a-z0-9_]*$/.test(nm) && nm !== "0") {
      errors.push(`Nom de nœud invalide : « ${part.name} » (lettres, chiffres, _)`);
      continue;
    }
    const k = key(pinsOf(part)[0]);
    const first = labelFirst.get(nm);
    if (first) uf.union(k, first);
    else labelFirst.set(nm, k);
  }

  const gndRoots = new Set<string>();
  for (const part of doc.parts) if (part.kind === "GND") gndRoots.add(uf.find(key(pinsOf(part)[0])));
  for (const [nm, k] of labelFirst) if (nm === "0" || nm === "gnd") gndRoots.add(uf.find(k));

  const rootName = new Map<string, string>();
  for (const r of gndRoots) rootName.set(r, "0");
  for (const [nm, k] of labelFirst) {
    const r = uf.find(k);
    const prev = rootName.get(r);
    if (!prev) rootName.set(r, nm);
    else if (prev !== nm && nm !== "gnd") warnings.push(`Un même nœud porte deux noms : ${prev} et ${nm}`);
  }
  const usedNames = new Set(labelFirst.keys());
  let n = 1;
  const pinNets = new Map<string, string[]>();
  const netPos = new Map<string, Pt>();
  const pinCount = new Map<string, number>();
  for (const part of doc.parts) {
    const pins = pinsOf(part);
    const names = pins.map((p) => {
      const r = uf.find(key(p));
      let nm = rootName.get(r);
      if (!nm) {
        do nm = `n${n++}`;
        while (usedNames.has(nm));
        rootName.set(r, nm);
      }
      if (!netPos.has(nm) && part.kind !== "NET") netPos.set(nm, p);
      if (part.kind !== "GND" && part.kind !== "NET") pinCount.set(nm, (pinCount.get(nm) ?? 0) + 1);
      return nm;
    });
    pinNets.set(part.id, names);
  }
  const netAt = new Map<string, string>();
  for (const p of points) {
    const nm = rootName.get(uf.find(key(p)));
    if (nm) netAt.set(key(p), nm);
  }
  for (const w of doc.wires) {
    const nm = rootName.get(uf.find(key(w.a)));
    if (nm) {
      const xs = [w.a.x, w.b.x].sort((a, b) => a - b);
      const ys = [w.a.y, w.b.y].sort((a, b) => a - b);
      if (w.a.x === w.b.x) for (let y = ys[0]; y <= ys[1]; y++) netAt.set(key({ x: w.a.x, y }), nm);
      else if (w.a.y === w.b.y) for (let x = xs[0]; x <= xs[1]; x++) netAt.set(key({ x, y: w.a.y }), nm);
    }
  }

  const junctions: Pt[] = [];
  for (const p of points) if ((degree.get(key(p)) ?? 0) >= 3) junctions.push(p);

  const real = doc.parts.filter((p) => p.kind !== "GND" && p.kind !== "NET");
  if (real.length === 0) errors.push("Circuit vide");
  else if (gndRoots.size === 0) errors.push("Aucune masse (GND) dans le circuit");
  const labelled = new Set(doc.parts.filter((p) => p.kind === "NET").map((p) => p.name.toLowerCase()));
  for (const part of real) {
    const nets = pinNets.get(part.id) ?? [];
    const ideal = part.kind === "OPAMP" && (part.model ?? "").toUpperCase() === "IDEAL";
    nets.forEach((nm, i) => {
      if (ideal && (i === 2 || i === 3)) return;
      const pn = PIN_NAMES[part.kind]?.[i] ?? String(i + 1);
      if (nm !== "0" && !labelled.has(nm) && (pinCount.get(nm) ?? 0) < 2) warnings.push(`${part.name} : broche ${pn} non connectée`);
    });
    if (nets.length === 2 && nets[0] === nets[1]) warnings.push(`${part.name} est court-circuité`);
  }
  const names = new Set<string>();
  for (const p of real) {
    const u = p.name.toUpperCase();
    if (names.has(u)) errors.push(`Nom en double : ${p.name}`);
    names.add(u);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(p.name)) errors.push(`Nom invalide : ${p.name}`);
  }
  const nets = new Set<string>(["0"]);
  for (const part of doc.parts) if (part.kind !== "NET") for (const nm of pinNets.get(part.id) ?? []) nets.add(nm);
  for (const w of doc.wires) {
    const nm = rootName.get(uf.find(key(w.a)));
    if (nm) nets.add(nm);
  }
  const floating = new Set<string>();
  for (const part of doc.parts) {
    if (part.kind !== "NET") continue;
    const nm = (pinNets.get(part.id) ?? [])[0];
    if (!nm || !nets.has(nm) || (nm !== "0" && !(pinCount.get(nm) ?? 0))) {
      floating.add(part.id);
      warnings.push(`Étiquette « ${part.name} » non reliée : pose sa pointe sur un fil`);
    }
  }
  return { netAt, pinNets, netPos, junctions, warnings, errors, nets, floating };
}

export function netOfPoint(t: Topology, p: Pt): string | undefined {
  return t.netAt.get(key(p));
}

function v(s: string, who: string, errors: string[]): string {
  const x = s.trim();
  if (!validValue(x)) errors.push(`${who} : valeur invalide « ${s} »`);
  return x;
}

function srcSpec(part: Part, errors: string[]): string[] {
  const s = part.src!;
  const w = (x: string) => v(x, part.name, errors);
  let out = `DC ${w(s.dc || "0")} AC ${w(s.ac || "0")}`;
  if (s.wave === "sin") out += ` SIN(${w(s.sin.off)} ${w(s.sin.amp)} ${w(s.sin.freq)})`;
  if (s.wave === "pulse") {
    const p = s.pulse;
    out += ` PULSE(${[p.v1, p.v2, p.td, p.tr, p.tf, p.pw, p.per].map(w).join(" ")})`;
  }
  if (s.wave === "pwl") {
    const r = parsePwl(s.pwl?.text ?? "");
    if (r.error) {
      errors.push(`${part.name} : ${r.error}`);
      return [out];
    }
    const pl = pwlSpice(r.pts, !!s.pwl?.repeat);
    return [`${out} ${pl[0]}`, ...pl.slice(1)];
  }
  return [out];
}

const SPICE_LETTER: Partial<Record<string, string>> = { E: "E", G: "G", F: "F", H: "H", B: "B", SW: "S" };

export function spiceName(p: Part): string {
  const L = SPICE_LETTER[p.kind];
  if (!L) return p.name;
  return p.name.toUpperCase().startsWith(L) ? p.name : `${L}${p.name}`;
}

export interface Netlist {
  lines: string[];
  errors: string[];
  warnings: string[];
}

export function buildNetlist(doc: Doc, t: Topology, mode: "tran" | "ac" | "dc" | "noise" | "op", saves: string[] = []): Netlist {
  const errors = [...t.errors];
  const warnings = [...t.warnings];
  const lines = ["* FouSpice"];
  const models = new Map<string, string>();
  for (const part of doc.parts) {
    if (part.kind === "GND" || part.kind === "NET") continue;
    const nets = t.pinNets.get(part.id)!;
    const [a, b] = nets;
    switch (part.kind) {
      case "R":
      case "C":
      case "L":
        lines.push(`${part.name} ${a} ${b} ${v(part.value, part.name, errors)}`);
        break;
      case "D":
      case "Q":
      case "M": {
        const m = resolveModel(part.kind, part.model, doc.library ?? []);
        if (!m) {
          errors.push(`${part.name} : modèle introuvable`);
          break;
        }
        const mt = modelText(m, doc.library ?? []);
        if (mt) models.set(mt.key, mt.text);
        lines.push(`${part.name} ${nets.join(" ")} ${m.spice}`);
        break;
      }
      case "OPAMP": {
        const m = resolveModel("OPAMP", part.model, doc.library ?? []);
        if (!m) {
          errors.push(`${part.name} : modèle introuvable`);
          break;
        }
        const [inp, inn, vcc, vee, out] = nets;
        if (m.name === "IDEAL") {
          lines.push(`E${part.name} ${out} 0 ${inp} ${inn} 1meg`);
          break;
        }
        const mt = modelText(m, doc.library ?? []);
        if (mt) models.set(mt.key, mt.text);
        lines.push(`X${part.name} ${inp} ${inn} ${vcc} ${vee} ${out} ${m.spice}`);
        break;
      }
      case "E":
      case "G": {
        const k = v(part.value, part.name, errors);
        lines.push(`${spiceName(part)} ${nets.join(" ")} ${k}`);
        break;
      }
      case "F":
      case "H": {
        const k = v(part.value, part.name, errors);
        const sn = `V_${part.name.toLowerCase()}_sense`;
        lines.push(`${sn} ${nets[2]} ${nets[3]} 0`);
        lines.push(`${spiceName(part)} ${nets[0]} ${nets[1]} ${sn} ${k}`);
        break;
      }
      case "B": {
        const m = /^\s*([VI])\s*=\s*(.+)$/i.exec(part.value);
        if (!m) {
          errors.push(`${part.name} : écris « V=expression » ou « I=expression »`);
          break;
        }
        lines.push(`${spiceName(part)} ${a} ${b} ${m[1].toUpperCase()}=${m[2].trim()}`);
        break;
      }
      case "TF": {
        try {
          lines.push(...realize(part.name, part.value, a, b).lines);
        } catch (e) {
          errors.push(`${part.name} : H(s) ${e instanceof Error ? e.message : String(e)}`);
        }
        break;
      }
      case "SW": {
        const pr = { ...defaultParams("SW")!, ...(part.params ?? {}) };
        const mn = `sw_${part.name.toLowerCase()}`;
        lines.push(`${spiceName(part)} ${nets.join(" ")} ${mn}`);
        models.set(mn, `.model ${mn} SW(VT=${v(pr.vt, part.name, errors)} VH=${v(pr.vh, part.name, errors)} RON=${v(pr.ron, part.name, errors)} ROFF=${v(pr.roff, part.name, errors)})`);
        break;
      }
      case "COMP": {
        const pr = { ...defaultParams("COMP")!, ...(part.params ?? {}) };
        const [ip, inn, o] = nets;
        const hi = v(pr.vhi, part.name, errors);
        const lo = v(pr.vlo, part.name, errors);
        const h = v(pr.hyst, part.name, errors);
        const nm = part.name.toLowerCase();
        const x = `_${nm}_x`;
        const mid = `((${hi})+(${lo}))/2`;
        const half = `((${hi})-(${lo}))/2`;
        lines.push(`B_${nm} ${x} 0 V=${mid}+${half}*tanh(2e4*(V(${ip})-V(${inn})+(${h})/2*(V(${o})-${mid})/(${half})))`);
        lines.push(`R_${nm} ${x} ${o} 1`);
        lines.push(`C_${nm} ${o} 0 10p`);
        break;
      }
      case "V":
      case "I":
        {
          const sp = srcSpec(part, errors);
          lines.push(`${part.name} ${a} ${b} ${sp[0]}`, ...sp.slice(1));
        }
        break;
    }
  }
  for (const t of models.values()) lines.push(...t.split("\n"));
  if (mode !== "op" && mode !== "noise" && saves.length) lines.push(`.save ${saves.join(" ")}`);

  const an = doc.analysis;
  const temp = (an.temp ?? "").trim();
  if (temp && temp !== "27") {
    const tv = parseSpice(temp);
    if (tv === null) errors.push(`Température invalide « ${temp} »`);
    else lines.push(`.temp ${tv}`);
  }
  if (mode === "tran") {
    const step = v(an.tran.tstep, "Transitoire", errors);
    const stop = v(an.tran.tstop, "Transitoire", errors);
    const start = an.tran.tstart.trim();
    lines.push(`.tran ${step} ${stop}${start && start !== "0" ? " " + v(start, "Transitoire", errors) : ""}`);
  } else if (mode === "ac") {
    lines.push(`.ac dec ${v(an.ac.ppd, "AC", errors)} ${v(an.ac.fstart, "AC", errors)} ${v(an.ac.fstop, "AC", errors)}`);
    const hasAc = doc.parts.some((p) => (p.kind === "V" || p.kind === "I") && p.src && parseFloat(p.src.ac) !== 0);
    if (!hasAc) warnings.push("Aucune source avec amplitude AC ≠ 0");
  } else if (mode === "noise") {
    const nc = an.noise ?? { out: "out", ref: "", src: "V1" };
    const out = nc.out.trim().toLowerCase();
    const ref = nc.ref.trim().toLowerCase();
    const src = doc.parts.find((p) => (p.kind === "V" || p.kind === "I") && p.name.toLowerCase() === nc.src.trim().toLowerCase());
    if (!out || !t.nets.has(out)) errors.push(`Bruit : nœud de sortie « ${nc.out} » inconnu (nomme-le avec N)`);
    if (ref && ref !== "0" && ref !== "gnd" && !t.nets.has(ref)) errors.push(`Bruit : nœud de référence « ${nc.ref} » inconnu`);
    if (!src) errors.push(`Bruit : source d'entrée « ${nc.src} » introuvable (source V ou I)`);
    else if (!src.src || !(parseSpice(src.src.ac || "0"))) warnings.push(`Bruit : ${src.name} sans amplitude AC, le bruit ramené en entrée sera infini`);
    const vr = ref && ref !== "0" && ref !== "gnd" ? `v(${out},${ref})` : `v(${out})`;
    lines.push(`.noise ${vr} ${src?.name ?? nc.src} dec ${v(an.ac.ppd, "AC", errors)} ${v(an.ac.fstart, "AC", errors)} ${v(an.ac.fstop, "AC", errors)}`);
  } else if (mode === "dc") {
    const src = doc.parts.find((p) => (p.kind === "V" || p.kind === "I") && p.name.toLowerCase() === an.dc.src.trim().toLowerCase());
    if (!src) errors.push(`Balayage DC : source « ${an.dc.src} » introuvable (choisis une source V ou I)`);
    const a = v(an.dc.start, "Balayage DC", errors);
    const b = v(an.dc.stop, "Balayage DC", errors);
    let step = v(an.dc.step, "Balayage DC", errors);
    const [na, nb, ns] = [parseSpice(a), parseSpice(b), parseSpice(step)];
    if (ns === 0) errors.push("Balayage DC : le pas ne peut pas être nul");
    if (na !== null && nb !== null && ns !== null && ns !== 0) {
      if ((nb - na) / Math.abs(ns) > 1e6) errors.push("Balayage DC : plus d'un million de points, augmente le pas");
      step = String(nb >= na ? Math.abs(ns) : -Math.abs(ns));
    }
    lines.push(`.dc ${src?.name ?? an.dc.src} ${a} ${b} ${step}`);
  } else {
    lines.push(".op");
  }
  lines.push(".end");
  return { lines, errors, warnings };
}
