export type ModelType = "D" | "NPN" | "PNP" | "NMOS" | "PMOS" | "OPAMP" | "SUBCKT";

export interface LibEntry {
  name: string;
  type: ModelType;
  pins?: string[];
  note?: string;
}

export interface LibFile {
  id: string;
  file: string;
  text: string;
  entries: LibEntry[];
}

interface Builtin extends LibEntry {
  spice: string;
  text: string;
}

function opamp(name: string, p: { a0: number; gbw: number; sr: number; voh: number; vol: number; iq: number; ro: number }): string {
  const gm = 1e-3;
  const r1 = p.a0 / gm;
  const c1 = gm / (2 * Math.PI * p.gbw);
  const imax = p.sr * c1;
  return [
    `.subckt ${name} inp inn vcc vee out`,
    `Rin inp inn 1e12`,
    `Bg 0 n1 I=max(min(${gm}*(V(inp)-V(inn)),${imax.toPrecision(4)}),-${imax.toPrecision(4)})`,
    `R1 n1 0 ${r1.toPrecision(4)}`,
    `C1 n1 0 ${c1.toPrecision(4)}`,
    `Dp n1 vcc DCLAMP`,
    `Dn vee n1 DCLAMP`,
    `Bo o2 0 V=max(min(V(n1),V(vcc)-${p.voh}),V(vee)+${p.vol})`,
    `Ro o2 out ${p.ro}`,
    `Iq vcc vee ${p.iq}`,
    `.model DCLAMP D(Is=1e-14 N=0.05)`,
    `.ends ${name}`,
  ].join("\n");
}

export const BUILTINS: Builtin[] = [
  { name: "1N4148", type: "D", spice: "D_1N4148", note: "signal", text: ".model D_1N4148 D(Is=2.52n Rs=0.568 N=1.752 Cjo=4p M=0.4 tt=20n Bv=100 Ibv=100u)" },
  { name: "1N4007", type: "D", spice: "D_1N4007", note: "redressement", text: ".model D_1N4007 D(Is=7.03n Rs=0.034 N=1.8 Cjo=10p M=0.33 tt=4.3u Bv=1000 Ibv=5u)" },
  { name: "1N5819", type: "D", spice: "D_1N5819", note: "Schottky", text: ".model D_1N5819 D(Is=31.7u Rs=0.051 N=1.373 Cjo=110p M=0.35 Eg=0.69 Xti=2 Bv=40 Ibv=1m)" },
  { name: "LED_RED", type: "D", spice: "D_LED_RED", note: "LED rouge", text: ".model D_LED_RED D(Is=93p Rs=2.5 N=3.73 Cjo=10p Bv=5 Ibv=10u Eg=1.9)" },
  {
    name: "2N2222",
    type: "NPN",
    spice: "Q_2N2222",
    text: ".model Q_2N2222 NPN(Is=14.34f Xti=3 Eg=1.11 Vaf=74.03 Bf=255.9 Ne=1.307 Ise=14.34f Ikf=.2847 Xtb=1.5 Br=6.092 Nc=2 Rc=1 Cjc=7.306p Mjc=.3416 Vjc=.75 Fc=.5 Cje=22.01p Mje=.377 Vje=.75 Tr=46.91n Tf=411.1p Itf=.6 Vtf=1.7 Xtf=3 Rb=10)",
  },
  {
    name: "2N3906",
    type: "PNP",
    spice: "Q_2N3906",
    text: ".model Q_2N3906 PNP(Is=1.41f Xti=3 Eg=1.11 Vaf=18.7 Bf=180.7 Ne=1.5 Ikf=80m Xtb=1.5 Br=4.977 Nc=2 Rc=2.5 Cjc=9.728p Mjc=.5776 Vjc=.75 Fc=.5 Cje=8.063p Mje=.3677 Vje=.75 Tr=33.42n Tf=179.3p Itf=.4 Vtf=4 Xtf=6 Rb=10)",
  },
  { name: "NPN", type: "NPN", spice: "Q_NPN", note: "générique β=100", text: ".model Q_NPN NPN(Is=1e-14 Bf=100 Vaf=100)" },
  { name: "PNP", type: "PNP", spice: "Q_PNP", note: "générique β=100", text: ".model Q_PNP PNP(Is=1e-14 Bf=100 Vaf=100)" },
  {
    name: "BS170",
    type: "NMOS",
    spice: "M_BS170",
    note: "approx.",
    text: ".model M_BS170 VDMOS(Vto=2.1 Kp=0.25 Rd=1.2 Rs=0.3 Rg=10 Cgs=40p Cgdmax=12p Cgdmin=2p Cjo=25p Is=1p Rb=0.5)",
  },
  {
    name: "IRF540",
    type: "NMOS",
    spice: "M_IRF540",
    note: "approx.",
    text: ".model M_IRF540 VDMOS(Vto=3.5 Kp=12 Rd=20m Rs=10m Rg=3 Cgdmax=1n Cgdmin=80p Cgs=1.4n Cjo=700p Is=50p Rb=12m)",
  },
  {
    name: "IRF9540",
    type: "PMOS",
    spice: "M_IRF9540",
    note: "approx.",
    text: ".model M_IRF9540 VDMOS(pchan Vto=-3.5 Kp=8 Rd=60m Rs=20m Rg=3 Cgdmax=.8n Cgdmin=80p Cgs=1.2n Cjo=600p Is=50p Rb=40m)",
  },
  { name: "IDEAL", type: "OPAMP", spice: "", note: "gain 10⁶, sans rails", text: "" },
  {
    name: "TL072",
    type: "OPAMP",
    spice: "OA_TL072",
    note: "comportemental : 3 MHz, 13 V/µs",
    text: opamp("OA_TL072", { a0: 200e3, gbw: 3e6, sr: 13e6, voh: 1.5, vol: 1.5, iq: 1.4e-3, ro: 50 }),
  },
  {
    name: "LM358",
    type: "OPAMP",
    spice: "OA_LM358",
    note: "comportemental : 0,7 MHz, 0,3 V/µs, sortie jusqu'à V−",
    text: opamp("OA_LM358", { a0: 100e3, gbw: 0.7e6, sr: 0.3e6, voh: 1.5, vol: 0.02, iq: 0.5e-3, ro: 100 }),
  },
  {
    name: "OPA_RR",
    type: "OPAMP",
    spice: "OA_RR",
    note: "rail-to-rail générique : 10 MHz, 10 V/µs",
    text: opamp("OA_RR", { a0: 1e6, gbw: 10e6, sr: 10e6, voh: 0.05, vol: 0.05, iq: 1e-3, ro: 30 }),
  },
];

export const DEFAULT_MODEL: Record<string, string> = { D: "1N4148", Q: "2N2222", M: "IRF540", OPAMP: "TL072" };

export function partTypes(kind: string): ModelType[] {
  return kind === "D" ? ["D"] : kind === "Q" ? ["NPN", "PNP"] : kind === "M" ? ["NMOS", "PMOS"] : kind === "OPAMP" ? ["OPAMP"] : [];
}

export interface ResolvedModel {
  name: string;
  type: ModelType;
  spice: string;
  note?: string;
  source: "builtin" | string;
}

const ident = (s: string) => s.replace(/[^A-Za-z0-9_]/g, "_");

export function availableModels(kind: string, lib: LibFile[]): ResolvedModel[] {
  const types = partTypes(kind);
  const out: ResolvedModel[] = BUILTINS.filter((b) => types.includes(b.type)).map((b) => ({ name: b.name, type: b.type, spice: b.spice, note: b.note, source: "builtin" }));
  for (const f of lib)
    for (const e of f.entries) {
      const t: ModelType = e.type === "SUBCKT" && e.pins?.length === 5 && kind === "OPAMP" ? "OPAMP" : e.type;
      if (types.includes(t) && !out.some((o) => o.name.toLowerCase() === e.name.toLowerCase()))
        out.push({ name: e.name, type: t, spice: e.name, note: f.file, source: f.id });
    }
  return out;
}

export function resolveModel(kind: string, name: string | undefined, lib: LibFile[]): ResolvedModel | undefined {
  const all = availableModels(kind, lib);
  return all.find((m) => m.name.toLowerCase() === (name ?? "").toLowerCase()) ?? all.find((m) => m.name === DEFAULT_MODEL[kind]);
}

export function modelText(m: ResolvedModel, lib: LibFile[]): { key: string; text: string } | null {
  if (m.source === "builtin") {
    const b = BUILTINS.find((x) => x.name === m.name);
    return b && b.text ? { key: `b:${b.name}`, text: b.text } : null;
  }
  const f = lib.find((x) => x.id === m.source);
  return f ? { key: `f:${f.id}`, text: cleanLibText(f.text) } : null;
}

export function cleanLibText(text: string): string {
  const out: string[] = [];
  let skip = false;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim().toLowerCase();
    if (l.startsWith(".control")) skip = true;
    if (!skip && !/^\.(end|tran|ac|dc|op|probe|options?|backanno|save|print|plot)\b/.test(l)) out.push(raw);
    if (l.startsWith(".endc")) skip = false;
  }
  return out.join("\n");
}

function joinContinuations(text: string): string[] {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.replace(/\s*;.*$/, "").replace(/\s*\$.*$/, "");
    if (/^\s*\*/.test(l) || !l.trim()) continue;
    if (/^\s*\+/.test(l) && lines.length) lines[lines.length - 1] += " " + l.replace(/^\s*\+/, "");
    else lines.push(l.trim());
  }
  return lines;
}

export function parseLib(text: string): { entries: LibEntry[]; errors: string[] } {
  const entries: LibEntry[] = [];
  const errors: string[] = [];
  let depth = 0;
  for (const l of joinContinuations(text)) {
    const low = l.toLowerCase();
    if (low.startsWith(".subckt")) {
      const toks = l.split(/\s+/);
      if (depth === 0) {
        const name = toks[1];
        const pins: string[] = [];
        for (const t of toks.slice(2)) {
          if (/^params:/i.test(t) || t.includes("=")) break;
          pins.push(t);
        }
        if (name) entries.push({ name, type: "SUBCKT", pins });
      }
      depth++;
    } else if (low.startsWith(".ends")) {
      depth = Math.max(0, depth - 1);
    } else if (low.startsWith(".model") && depth === 0) {
      const m = /^\.model\s+(\S+)\s+([A-Za-z]+)/i.exec(l);
      if (!m) {
        errors.push(`Ligne .model illisible : ${l.slice(0, 60)}`);
        continue;
      }
      const t = m[2].toUpperCase();
      const pchan = /\bpchan\b/i.test(l);
      const type: ModelType | null =
        t === "D" ? "D" : t === "NPN" ? "NPN" : t === "PNP" ? "PNP" : t === "NMOS" ? "NMOS" : t === "PMOS" ? "PMOS" : t === "VDMOS" ? (pchan ? "PMOS" : "NMOS") : null;
      if (type) entries.push({ name: m[1], type });
    }
  }
  if (depth !== 0) errors.push("Un .subckt n'est pas fermé par .ends");
  if (entries.length === 0) errors.push("Aucun .model ni .subckt reconnu dans ce fichier");
  return { entries, errors };
}

export const spiceIdent = ident;
