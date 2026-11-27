import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Doc, Kind, McCfg, Part, Pt, Rot, SrcParams, StepCfg, TRACE_COLORS, defaultDc, defaultMc, defaultNoise, defaultParams, defaultSrc, defaultStep, uid } from "../src/model";
import { netlistOf, simulateNetlist } from "./fsp";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type Src = Partial<Omit<SrcParams, "sin" | "pulse">> & { sin?: Partial<SrcParams["sin"]>; pulse?: Partial<SrcParams["pulse"]> };

class Ex {
  parts: Part[] = [];
  wires: { id: string; a: Pt; b: Pt }[] = [];
  probes: Doc["probes"] = [];
  colors = 0;
  p(kind: Kind, name: string, x: number, y: number, extra: Partial<Part> = {}, rot: Rot = 0) {
    this.parts.push({ id: uid(), kind, name, x, y, rot, value: "", ...(defaultParams(kind) ? { params: defaultParams(kind) } : {}), ...extra });
    return this;
  }
  src(kind: "V" | "I", name: string, x: number, y: number, s: Src, rot: Rot = 0) {
    const d = defaultSrc(kind);
    return this.p(kind, name, x, y, { src: { ...d, ...s, sin: { ...d.sin, ...s.sin }, pulse: { ...d.pulse, ...s.pulse } } as SrcParams }, rot);
  }
  w(...pts: [number, number][]) {
    for (let i = 1; i < pts.length; i++) this.wires.push({ id: uid(), a: { x: pts[i - 1][0], y: pts[i - 1][1] }, b: { x: pts[i][0], y: pts[i][1] } });
    return this;
  }
  gnd(x: number, y: number) {
    return this.p("GND", "", x, y);
  }
  net(name: string, x: number, y: number, left = false) {
    return this.p("NET", name, x, y, {}, left ? 2 : 0);
  }
  vprobe(x: number, y: number) {
    this.probes.push({ id: uid(), type: "v", at: { x, y }, color: TRACE_COLORS[this.colors++ % TRACE_COLORS.length] });
    return this;
  }
  iprobe(name: string) {
    const part = this.parts.find((q) => q.name === name)!;
    this.probes.push({ id: uid(), type: "i", part: part.id, color: TRACE_COLORS[this.colors++ % TRACE_COLORS.length] });
    return this;
  }
  doc(
    title: string,
    description: string,
    o: {
      mode: "tran" | "ac" | "dc" | "noise";
      noise?: [string, string, string];
      measNoise?: string[];
      mc?: Partial<McCfg>;
      dc?: [string, string, string, string];
      rowsDc?: [string, number][];
      measDc?: string[];
      step?: Partial<StepCfg>;
      tran?: [string, string];
      ac?: [string, string, string];
      measTran?: string[];
      measAc?: string[];
      rowsTran?: [string, number][];
      rowsAc?: [string, number][];
    },
  ): Doc {
    const rows = (r: [string, number][] = []) =>
      r.map(([expr, plot]) => ({ id: uid(), expr, plot, color: TRACE_COLORS[this.colors++ % TRACE_COLORS.length], on: true }));
    return {
      version: 1,
      meta: { title, description },
      library: [],
      parts: this.parts,
      wires: this.wires,
      probes: this.probes,
      analysis: {
        mode: o.mode,
        tran: { tstop: o.tran?.[0] ?? "5m", tstep: o.tran?.[1] ?? "1u", tstart: "0" },
        ac: { fstart: o.ac?.[0] ?? "10", fstop: o.ac?.[1] ?? "1meg", ppd: o.ac?.[2] ?? "50" },
        dc: o.dc ? { src: o.dc[0], start: o.dc[1], stop: o.dc[2], step: o.dc[3] } : defaultDc(),
        rows: { tran: rows(o.rowsTran), ac: rows(o.rowsAc), dc: rows(o.rowsDc), noise: [] },
        meas: {
          tran: (o.measTran ?? []).map((expr) => ({ id: uid(), expr })),
          ac: (o.measAc ?? []).map((expr) => ({ id: uid(), expr })),
          dc: (o.measDc ?? []).map((expr) => ({ id: uid(), expr })),
          noise: (o.measNoise ?? []).map((expr) => ({ id: uid(), expr })),
        },
        step: { ...defaultStep(), ...(o.step ?? {}) },
        noise: o.noise ? { out: o.noise[0], ref: o.noise[1], src: o.noise[2] } : defaultNoise(),
        mc: { ...defaultMc(), ...(o.mc ?? {}) },
        temp: "27",
      },
    };
  }
}

const sin = (amp: string, freq: string, ac = "1", dc = "0"): Src => ({ dc, ac, wave: "sin", sin: { off: "0", amp, freq } });
const dc = (v: string): Src => ({ dc: v, ac: "0", wave: "none" });

function supplies(e: Ex, x: number, y: number, v = "15") {
  e.src("V", "VCC", x, y, dc(v)).net("vcc", x, y - 2).gnd(x, y + 2);
  e.src("V", "VEE", x + 4, y, dc(v), 2).net("vee", x + 4, y - 2).gnd(x + 4, y + 2);
}

const EXAMPLES: [string, Doc][] = [];
const add = (file: string, d: Doc) => EXAMPLES.push([file, d]);

{
  const e = new Ex();
  e.src("V", "V1", 0, 0, sin("1", "1k"))
    .p("R", "R1", 4, -2, { value: "1k" }, 1)
    .p("C", "C1", 8, 0, { value: "100n" })
    .w([0, -2], [2, -2])
    .w([6, -2], [8, -2])
    .gnd(0, 2)
    .gnd(8, 2)
    .net("in", 0, -2, true)
    .net("out", 8, -2);
  add("01-filtre-rc-passe-bas", e.doc("Filtre RC passe-bas", "Coupure à 1/(2πRC) ≈ 1,59 kHz, pente −20 dB/décade.", {
    rowsTran: [["V(in)", 1], ["V(out)", 1]], rowsAc: [["db(V(out)/V(in))", 1], ["ph(V(out)/V(in))", 2]],
    mode: "ac",
    measTran: ["pp(V(out))", "pp(V(out))/pp(V(in))"],
    measAc: ["bw(V(out)/V(in))", "at(ph(V(out)/V(in)), 1k)"],
  }));
}

{
  const e = new Ex();
  e.src("V", "V1", 0, 0, sin("1", "1k"))
    .p("C", "C1", 4, -2, { value: "100n" }, 1)
    .p("R", "R1", 8, 0, { value: "1k" })
    .w([0, -2], [2, -2])
    .w([6, -2], [8, -2])
    .gnd(0, 2)
    .gnd(8, 2)
    .net("in", 0, -2, true)
    .net("out", 8, -2);
  add("02-filtre-rc-passe-haut", e.doc("Filtre RC passe-haut", "Coupure à 1,59 kHz, +20 dB/décade sous la coupure.", {
    rowsTran: [["V(in)", 1], ["V(out)", 1]], rowsAc: [["db(V(out)/V(in))", 1], ["ph(V(out)/V(in))", 2]],
    mode: "ac",
    measAc: ["cross(db(V(out)/V(in)), -3)", "at(db(V(out)/V(in)), 100)", "at(ph(V(out)/V(in)), 1.59k)"],
  }));
}

{
  const e = new Ex();
  e.src("V", "V1", 0, 0, { dc: "0", ac: "1", wave: "pulse", pulse: { v1: "0", v2: "1", td: "0", tr: "1u", tf: "1u", pw: "0.5m", per: "1m" } })
    .p("R", "R1", 4, -2, { value: "10" }, 1)
    .p("L", "L1", 8, -2, { value: "1m" }, 1)
    .p("C", "C1", 12, 0, { value: "1u" })
    .w([0, -2], [2, -2])
    .w([10, -2], [12, -2])
    .gnd(0, 2)
    .gnd(12, 2)
    .net("in", 0, -2, true)
    .net("out", 12, -2);
  add("03-rlc-serie-resonance", e.doc("Circuit RLC série", "Résonance à 1/(2π√LC) ≈ 5,03 kHz, Q ≈ 3,2. En transitoire : réponse oscillante à un échelon.", {
    rowsTran: [["V(in)", 1], ["V(out)", 1]], rowsAc: [["db(V(out)/V(in))", 1], ["ph(V(out)/V(in))", 2]],
    mode: "ac",
    tran: ["1m", "0.5u"],
    ac: ["100", "100k", "200"],
    measAc: ["xmax(db(V(out)/V(in)))", "max(db(V(out)/V(in)))"],
    measTran: ["max(V(out))", "xmax(V(out))"],
  }));
}

{
  const e = new Ex();
  e.p("OPAMP", "U1", 4, 0, { model: "TL072" })
    .p("R", "R1", -2, -1, { value: "1k" }, 1)
    .p("R", "R2", 4, -5, { value: "10k" }, 1)
    .w([0, -1], [1, -1])
    .w([0, -1], [0, -5], [2, -5])
    .w([6, -5], [8, -5], [8, 0], [7, 0])
    .w([1, 1], [0, 1], [0, 3])
    .gnd(0, 3)
    .src("V", "VIN", -8, 1, sin("1", "1k"))
    .w([-8, -1], [-4, -1])
    .gnd(-8, 3)
    .net("in", -8, -1, true)
    .net("out", 8, 0)
    .net("vcc", 4, -2)
    .net("vee", 4, 2);
  supplies(e, 14, 0);
  add("04-ampli-inverseur-tl072", e.doc("Ampli inverseur TL072 (gain −10)", "Gain −R2/R1 = −10 (20 dB). Bande ≈ GBW/11 ≈ 270 kHz. Monte VIN à 2 V pour voir la saturation à ±13,5 V.", {
    rowsTran: [["V(in)", 1], ["V(out)", 1]], rowsAc: [["db(V(out)/V(in))", 1], ["ph(V(out)/V(in))", 2]],
    mode: "tran",
    tran: ["3m", "1u"],
    ac: ["10", "10meg", "50"],
    measTran: ["pp(V(out))/pp(V(in))", "max(V(out))"],
    measAc: ["at(db(V(out)/V(in)), 1k)", "bw(V(out)/V(in))"],
    dc: ["VIN", "-2", "2", "5m"],
    rowsDc: [["V(out)", 1]],
    measDc: ["max(V(out))", "min(V(out))"],
  }));
}

{
  const e = new Ex();
  e.p("OPAMP", "U1", 4, 0, { model: "TL072" })
    .p("R", "RG", -2, 1, { value: "1k" })
    .gnd(-2, 3)
    .p("R", "RF", 4, -5, { value: "10k" }, 1)
    .w([1, -1], [-2, -1])
    .w([-2, -1], [-2, -5], [2, -5])
    .w([6, -5], [8, -5], [8, 0], [7, 0])
    .src("V", "VIN", -6, 7, sin("0.5", "1k"))
    .w([1, 1], [0, 1], [0, 5], [-6, 5])
    .gnd(-6, 9)
    .net("in", -6, 5, true)
    .net("out", 8, 0)
    .net("vcc", 4, -2)
    .net("vee", 4, 2);
  supplies(e, 14, 0);
  add("05-ampli-non-inverseur", e.doc("Ampli non-inverseur (gain 11)", "Gain 1 + RF/RG = 11 (20,8 dB), en phase avec l'entrée.", {
    rowsTran: [["V(in)", 1], ["V(out)", 1]], rowsAc: [["db(V(out)/V(in))", 1], ["ph(V(out)/V(in))", 2]],
    mode: "ac",
    tran: ["3m", "1u"],
    ac: ["10", "10meg", "50"],
    measTran: ["pp(V(out))/pp(V(in))"],
    measAc: ["at(db(V(out)/V(in)), 1k)", "bw(V(out)/V(in))"],
  }));
}

{
  const e = new Ex();
  e.p("OPAMP", "U1", 4, 0, { model: "IDEAL" })
    .p("R", "RG", -2, 1, { value: "1k" })
    .gnd(-2, 3)
    .p("R", "RF", 4, -5, { value: "9k" }, 1)
    .w([1, -1], [-2, -1])
    .w([-2, -1], [-2, -5], [2, -5])
    .w([6, -5], [8, -5], [8, 0], [7, 0])
    .src("V", "VIN", -6, 7, sin("0.1", "1k"))
    .w([1, 1], [0, 1], [0, 5], [-6, 5])
    .gnd(-6, 9)
    .p("R", "R1", 10, 0, { value: "10k" }, 1)
    .p("C", "C1", 12, 2, { value: "10n" })
    .gnd(12, 4)
    .w([12, 0], [16, 0])
    .p("R", "R2", 18, 0, { value: "10k" }, 1)
    .p("C", "C2", 20, 2, { value: "10n" })
    .gnd(20, 4)
    .w([20, 0], [24, 0])
    .p("R", "R3", 26, 0, { value: "10k" }, 1)
    .p("C", "C3", 28, 2, { value: "10n" })
    .gnd(28, 4)
    .net("in", -6, 5, true)
    .net("a", 8, 0)
    .net("fb", 28, 0);
  const d = e.doc(
    "Gain de boucle : oscillateur à déphasage RC",
    "T = K·H_RC, K = 1 + RF/RG = 10. Le réseau RC 3 cellules fait −180° à √6/(2πRC) ≈ 3,9 kHz en atténuant de 29 : marge de gain 20·log(29/10) ≈ 9,2 dB. Ouvre Interpréter (Ctrl+I) puis Black/Nyquist ; monte RF à 28k pour approcher l'oscillation.",
    {
      rowsTran: [["V(in)", 1], ["V(fb)", 1]],
      rowsAc: [["db(V(fb)/V(in))", 1], ["ph(V(fb)/V(in))", 2]],
      mode: "ac",
      tran: ["3m", "1u"],
      ac: ["10", "1meg", "100"],
      measAc: ["gm(V(fb)/V(in))", "pm(V(fb)/V(in))"],
    },
  );
  d.meta!.interp = "loop";
  add("13-gain-de-boucle-dephasage-rc", d);
}

{
  const e = new Ex();
  e.p("OPAMP", "U1", 10, 2, { model: "TL072" })
    .p("R", "R1", -2, 3, { value: "10k" }, 1)
    .p("R", "R2", 4, 3, { value: "10k" }, 1)
    .w([0, 3], [2, 3])
    .w([6, 3], [7, 3])
    .p("C", "C1", 1, -1, { value: "22n" })
    .w([1, 1], [1, 3])
    .w([1, -3], [14, -3], [14, 2], [13, 2])
    .p("C", "C2", 6, 5, { value: "11n" })
    .gnd(6, 7)
    .w([7, 1], [7, -2], [14, -2])
    .src("V", "VIN", -6, 5, sin("1", "500"))
    .w([-6, 3], [-4, 3])
    .gnd(-6, 7)
    .net("in", -6, 3, true)
    .net("out", 14, 2)
    .net("vcc", 10, 0)
    .net("vee", 10, 4);
  supplies(e, 20, 2);
  add("06-sallen-key-passe-bas", e.doc("Filtre actif Sallen-Key passe-bas", "Butterworth 2ᵉ ordre (Q ≈ 0,707), coupure ≈ 1 kHz, pente −40 dB/décade.", {
    rowsTran: [["V(in)", 1], ["V(out)", 1]], rowsAc: [["db(V(out)/V(in))", 1], ["ph(V(out)/V(in))", 2]],
    mode: "ac",
    tran: ["10m", "2u"],
    ac: ["10", "1meg", "50"],
    measAc: ["bw(V(out)/V(in))", "at(db(V(out)/V(in)), 10k)"],
    measTran: ["pp(V(out))"],
  }));
}

{
  const e = new Ex();
  e.src("V", "VIN", 0, 0, sin("10", "50", "0"))
    .p("D", "D1", 4, -2, { model: "1N4007" }, 3)
    .p("C", "C1", 8, 0, { value: "100u" })
    .p("R", "RL", 12, 0, { value: "1k" })
    .w([0, -2], [2, -2])
    .w([6, -2], [12, -2])
    .gnd(0, 2)
    .gnd(8, 2)
    .gnd(12, 2)
    .net("in", 0, -2, true)
    .net("out", 10, -2);
  add("07-redresseur-simple-alternance", e.doc("Redresseur simple alternance + filtrage", "Crête ≈ 10 V − 0,8 V. Ondulation ≈ I/(f·C) ≈ 1,7 V. Balaye C1 pour voir l'effet.", {
    rowsTran: [["V(in)", 1], ["V(out)", 1]],
    mode: "tran",
    tran: ["100m", "20u"],
    measTran: ["max(V(out))", "avg(V(out))"],
  }));
}

{
  const e = new Ex();
  e.src("V", "VIN", 0, 0, sin("12", "50", "0"))
    .p("D", "D1", 4, -2, { model: "1N4007" }, 3)
    .p("D", "D2", 4, 2, { model: "1N4007" }, 3)
    .p("D", "D3", 4, -6, { model: "1N4007" }, 1)
    .p("D", "D4", 4, 6, { model: "1N4007" }, 1)
    .w([0, -2], [2, -2])
    .w([0, 2], [2, 2])
    .w([2, -6], [1, -6], [1, -2])
    .w([2, 6], [1, 6], [1, 2])
    .w([6, -2], [7, -2], [7, 2], [6, 2])
    .w([6, -6], [9, -6], [9, 6], [6, 6])
    .gnd(9, 6)
    .p("R", "RL", 12, 0, { value: "1k" })
    .p("C", "C1", 17, 0, { value: "220u" })
    .w([7, -2], [17, -2])
    .w([12, 2], [12, 6], [9, 6])
    .w([17, 2], [17, 6], [12, 6])
    .net("a", 0, -2, true)
    .net("b", 0, 2, true)
    .net("out", 13, -2);
  add("08-pont-de-graetz", e.doc("Pont de Graetz (double alternance)", "Redressement des deux alternances : ondulation à 100 Hz, crête ≈ 12 V − 2×0,8 V.", {
    mode: "tran",
    tran: ["100m", "20u"],
    measTran: ["max(V(out))", "avg(V(out))"],
    rowsTran: [["V(out)", 1], ["V(a,b)", 2]],
  }));
}

{
  const e = new Ex();
  e.p("Q", "Q1", 10, 2, { model: "2N2222" })
    .p("R", "RC", 10, -3, { value: "2.2k" })
    .w([10, -1], [10, 0])
    .net("vcc", 10, -5)
    .p("R", "RE", 10, 7, { value: "470" })
    .w([10, 4], [10, 5])
    .gnd(10, 9)
    .p("C", "CE", 13, 7, { value: "100u" })
    .w([10, 5], [13, 5])
    .gnd(13, 9)
    .p("R", "RB1", 6, -1, { value: "47k" })
    .net("vcc", 6, -3)
    .w([6, 1], [6, 2], [8, 2])
    .p("R", "RB2", 6, 5, { value: "10k" })
    .w([6, 2], [6, 3])
    .gnd(6, 7)
    .p("C", "CIN", 2, 2, { value: "10u" }, 1)
    .w([4, 2], [6, 2])
    .src("V", "VIN", -2, 4, sin("10m", "1k"))
    .w([-2, 2], [0, 2])
    .gnd(-2, 6)
    .net("in", -2, 2, true)
    .p("C", "COUT", 14, -1, { value: "10u" }, 1)
    .w([10, -1], [12, -1])
    .p("R", "RL", 16, 1, { value: "10k" })
    .gnd(16, 3)
    .net("out", 16, -1)
    .src("V", "VCC", 22, 2, dc("12"))
    .net("vcc", 22, 0)
    .gnd(22, 4);
  add("09-emetteur-commun-2n2222", e.doc("Étage émetteur commun 2N2222", "Polarisation par pont diviseur, RE découplée par CE. Gain ≈ −gm·(RC‖RL) : environ 45 dB à 1 kHz.", {
    rowsTran: [["V(in)", 1], ["V(out)", 1]], rowsAc: [["db(V(out)/V(in))", 1], ["ph(V(out)/V(in))", 2]],
    mode: "ac",
    tran: ["3m", "1u"],
    ac: ["10", "10meg", "50"],
    measAc: ["at(db(V(out)/V(in)), 1k)", "max(db(V(out)/V(in)))"],
    measTran: ["pp(V(out))/pp(V(in))"],
  }));
}

{
  const e = new Ex();
  e.p("M", "M1", 8, 2, { model: "IRF540" })
    .gnd(8, 4)
    .p("R", "RL", 8, -3, { value: "10" })
    .w([8, -1], [8, 0])
    .net("vdd", 8, -5)
    .p("R", "RG", 1, 2, { value: "100" }, 1)
    .w([3, 2], [6, 2])
    .src("V", "VG", -4, 4, { dc: "0", ac: "0", wave: "pulse", pulse: { v1: "0", v2: "10", td: "0", tr: "50n", tf: "50n", pw: "0.5m", per: "1m" } })
    .w([-4, 2], [-1, 2])
    .gnd(-4, 6)
    .net("g", 5, 2, true)
    .net("d", 8, -1, true)
    .src("V", "VDD", 14, 2, dc("12"))
    .net("vdd", 14, 0)
    .gnd(14, 4);
  add("10-commutation-mosfet", e.doc("Commutation MOSFET IRF540", "Charge de 10 Ω commandée par un créneau 0–10 V à 1 kHz. Mesure des temps de commutation.", {
    mode: "tran",
    tran: ["3m", "0.2u"],
    measTran: ["fall(V(d))", "rise(V(d))", "max(I(RL))"],
    rowsTran: [["V(g)", 1], ["V(d)", 1], ["I(RL)", 2]],
  }));
}

{
  const e = new Ex();
  e.src("V", "V1", 0, 0, dc("5"))
    .p("R", "R1", 4, -2, { value: "220" }, 3)
    .p("D", "D1", 8, 0, { model: "LED_RED" })
    .w([0, -2], [2, -2])
    .w([6, -2], [8, -2])
    .gnd(0, 2)
    .gnd(8, 2)
    .net("a", 8, -2);
  add("11-led-resistance", e.doc("LED + résistance de limitation", "I = (5 V − VF)/220 Ω. Active Dynamic DC pour lire les tensions, balaye R1 pour régler le courant.", {
    mode: "tran",
    tran: ["1m", "10u"],
    measTran: ["avg(I(R1))", "avg(V(a))"],
    rowsTran: [["I(R1)", 1], ["V(a)", 2]],
  }));
}

{
  const e = new Ex();
  e.src("V", "V1", -2, 0, dc("12"))
    .p("R", "R1", 4, -2, { value: "10k" })
    .p("R", "R2", 4, 2, { value: "4.7k" })
    .w([-2, -2], [-2, -4], [4, -4])
    .gnd(-2, 2)
    .gnd(4, 4)
    .net("out", 4, 0, true);
  add("12-diviseur-de-tension", e.doc("Diviseur de tension", "Vout = 12 × R2/(R1+R2) ≈ 3,84 V. Idéal pour essayer Dynamic DC et le balayage de R2.", {
    mode: "tran",
    tran: ["1m", "10u"],
    measTran: ["avg(V(out))"],
    rowsTran: [["V(out)", 1]],
  }));
}

{
  const e = new Ex();
  e.src("V", "V1", 0, 0, dc("0.7"))
    .p("D", "D1", 4, 0, { model: "1N4148" })
    .w([0, -2], [4, -2])
    .gnd(0, 2)
    .gnd(4, 2)
    .net("a", 0, -2, true);
  add("14-caracteristique-diode", e.doc("Caractéristique I-V d'une diode", "Balayage DC de V1 de 0 à 0,9 V : courant exponentiel, seuil ≈ 0,6–0,7 V. Ouvre Interpréter pour la résistance dynamique.", {
    mode: "dc",
    dc: ["V1", "0", "0.9", "1m"],
    rowsDc: [["I(D1)", 1]],
    measDc: ["cross(I(D1), 1m)", "cross(I(D1), 10m)"],
  }));
}

{
  const e = new Ex();
  e.src("I", "IB", 4, 0, dc("20u"), 2)
    .gnd(4, 2)
    .w([4, -2], [6, -2], [6, 0], [8, 0])
    .p("Q", "Q1", 10, 0, { model: "2N2222" })
    .gnd(10, 2)
    .src("V", "VCE", 16, 0, dc("5"))
    .gnd(16, 2)
    .w([10, -2], [10, -4], [16, -4], [16, -2])
    .net("b", 6, -2)
    .net("c", 10, -4, true);
  add("15-reseau-caracteristiques-2n2222", e.doc("Réseau de caractéristiques Ic(Vce) du 2N2222", "Balayage DC de VCE, paramètre IB de 10 µA à 50 µA : zone de saturation à gauche, zone active (Ic ≈ β·IB) ensuite. Active « Paramètre » pour voir la famille.", {
    mode: "dc",
    dc: ["VCE", "0", "10", "10m"],
    rowsDc: [["I(Q1)", 1]],
    measDc: ["at(I(Q1), 5)", "at(I(Q1), 5)/20u"],
    step: { on: true, part: "IB", param: "dc", mode: "lin", from: "10u", to: "50u", by: "10u" },
  }));
}

{
  const e = new Ex();
  e.src("V", "VREF", 0, 0, { dc: "0", ac: "1", wave: "pulse", pulse: { v1: "0", v2: "1", td: "50m", tr: "1u", tf: "1u", pw: "1", per: "2" } })
    .gnd(0, 2)
    .net("ref", 0, -2, true)
    .w([0, -2], [3, -2], [3, -1])
    .p("E", "E1", 6, 0, { value: "1" })
    .gnd(6, 2)
    .net("err", 6, -2)
    .w([6, -2], [9, -2])
    .p("TF", "C1", 12, -2, { value: "2" })
    .w([15, -2], [18, -2])
    .net("u", 16, -2)
    .p("TF", "MOTEUR", 21, -2, { value: "20/(s*(1+0.05*s))" })
    .net("y", 24, -2)
    .w([24, -2], [24, 4], [3, 4], [3, 1]);
  const d = e.doc(
    "Asservissement de position (moteur DC + correcteur)",
    "E1 calcule l'erreur ref − y, C1 est le correcteur (P = 2), MOTEUR = 20/(s(1+0,05s)). Transitoire : réponse à un échelon. AC : V(y)/V(err) = gain de boucle → Interpréter. Essaie C1 = 2*(1+0.05*s)/(1+0.005*s) (avance de phase).",
    {
      mode: "tran",
      tran: ["600m", "0.5m"],
      ac: ["0.1", "10k", "50"],
      rowsTran: [["V(ref)", 1], ["V(y)", 1], ["V(u)", 2]],
      rowsAc: [["db(V(y)/V(err))", 1], ["ph(V(y)/V(err))", 2]],
      measTran: ["max(V(y))", "final(V(y))"],
      measAc: ["pm(V(y)/V(err))", "cross(db(V(y)/V(err)), 0)"],
    },
  );
  add("16-asservissement-moteur", d);
}

{
  const e = new Ex();
  e.src("V", "VIN", 0, 0, sin("2", "1k"))
    .gnd(0, 2)
    .net("in", 0, -2, true)
    .w([0, -2], [1, -2], [1, 1], [3, 1])
    .p("COMP", "CMP1", 6, 0, { params: { vhi: "5", vlo: "0", hyst: "1" } })
    .net("0", 3, -1, true)
    .net("out", 9, 0)
    .p("R", "RL", 9, 2, { value: "10k" })
    .gnd(9, 4);
  add("17-trigger-de-schmitt", e.doc("Comparateur à hystérésis (trigger de Schmitt)", "Bascule haut à +0,5 V et bas à −0,5 V (hystérésis 1 V) : insensible au bruit autour de zéro. Mets l'hystérésis à 0 pour comparer.", {
    mode: "tran",
    tran: ["3m", "1u"],
    rowsTran: [["V(in)", 1], ["V(out)", 1]],
    measTran: ["at(V(out), 1.0239m)", "at(V(out), 1.0569m)", "freq(V(out))"],
  }));
}

{
  const e = new Ex();
  e.src("V", "VC", 0, 0, sin("1", "10k", "0"))
    .gnd(0, 2)
    .net("c", 0, -2, true)
    .src("V", "VM", 5, 0, sin("0.5", "1k", "0"))
    .gnd(5, 2)
    .net("m", 5, -2, true)
    .p("B", "B1", 11, 0, { value: "V=(1+V(m))*V(c)" })
    .gnd(11, 2)
    .w([11, -2], [15, -2])
    .net("am", 15, -2)
    .p("R", "RL", 15, 0, { value: "1k" })
    .gnd(15, 2);
  add("18-modulation-am-source-b", e.doc("Modulation d'amplitude avec une source B", "B1 = (1 + V(m))·V(c) : porteuse 10 kHz modulée à 50 % par 1 kHz. Vue FFT : raie à 10 kHz et bandes latérales à 9 et 11 kHz.", {
    mode: "tran",
    tran: ["5m", "0.5u"],
    rowsTran: [["V(am)", 1], ["V(m)", 2]],
    measTran: ["max(V(am))", "min(V(am))"],
  }));
}

{
  const e = new Ex();
  e.src("V", "VIN", 0, 0, dc("12"))
    .gnd(0, 2)
    .net("vin", 0, -2, true)
    .w([0, -2], [4, -2])
    .p("SW", "S1", 6, -2, { params: { vt: "2.5", vh: "0.1", ron: "10m", roff: "1meg" } }, 1)
    .net("g", 7, -5)
    .net("0", 5, -5, true)
    .src("V", "VG", 14, -8, { dc: "0", ac: "0", wave: "pulse", pulse: { v1: "0", v2: "5", td: "0", tr: "100n", tf: "100n", pw: "25u", per: "50u" } })
    .gnd(14, -6)
    .net("g", 14, -10)
    .w([8, -2], [10, -2])
    .p("D", "D1", 10, 0, { model: "1N5819" }, 2)
    .gnd(10, 2)
    .net("sw", 10, -2)
    .w([10, -2], [12, -2])
    .p("L", "L1", 14, -2, { value: "100u" }, 1)
    .w([16, -2], [18, -2])
    .p("C", "C1", 18, 0, { value: "100u" })
    .gnd(18, 2)
    .w([18, -2], [22, -2])
    .p("R", "RL", 22, 0, { value: "5" })
    .gnd(22, 2)
    .net("out", 22, -2);
  add("19-hacheur-buck", e.doc("Hacheur abaisseur (buck) avec interrupteur commandé", "S1 commandé par un PWM 20 kHz à 50 % : Vout ≈ α·12 V − Vd ≈ 5,7 V. Observe l'ondulation et le démarrage oscillant (LC peu amorti).", {
    mode: "tran",
    tran: ["10m", "0.2u"],
    rowsTran: [["V(out)", 1], ["V(sw)", 2]],
    measTran: ["at(V(out), 9.9m)", "pp(V(sw))"],
  }));
}

{
  const e = new Ex();
  e.p("OPAMP", "U1", 10, 2, { model: "TL072" })
    .p("R", "R1", -2, 3, { value: "10k", tol: "1%" }, 1)
    .p("R", "R2", 4, 3, { value: "10k", tol: "1%" }, 1)
    .w([0, 3], [2, 3])
    .w([6, 3], [7, 3])
    .p("C", "C1", 1, -1, { value: "22n", tol: "5%" })
    .w([1, 1], [1, 3])
    .w([1, -3], [14, -3], [14, 2], [13, 2])
    .p("C", "C2", 6, 5, { value: "11n", tol: "5%" })
    .gnd(6, 7)
    .w([7, 1], [7, -2], [14, -2])
    .src("V", "VIN", -6, 5, sin("1", "500"))
    .w([-6, 3], [-4, 3])
    .gnd(-6, 7)
    .net("in", -6, 3, true)
    .net("out", 14, 2)
    .net("vcc", 10, 0)
    .net("vee", 10, 4);
  supplies(e, 20, 2);
  add("20-monte-carlo-sallen-key", e.doc("Monte Carlo : dispersion d'un Sallen-Key", "R à 1 %, C à 5 % : 200 tirages gaussiens. Histogrammes de fc et du gain à 10 kHz, puis bascule en « Pire cas » pour les bornes garanties.", {
    mode: "ac",
    ac: ["10", "1meg", "50"],
    rowsTran: [["V(in)", 1], ["V(out)", 1]],
    rowsAc: [["db(V(out)/V(in))", 1]],
    measAc: ["bw(V(out)/V(in))", "at(db(V(out)/V(in)), 10k)", "at(ph(V(out)/V(in)), 1k)"],
    mc: { on: true, kind: "mc", runs: "200", dist: "gauss", seed: "1" },
  }));
}

{
  const e = new Ex();
  e.p("OPAMP", "U1", 4, 0, { model: "TL072" })
    .p("R", "RG", -2, 1, { value: "1k" })
    .gnd(-2, 3)
    .p("R", "RF", 4, -5, { value: "100k" }, 1)
    .p("C", "CF", 4, -9, { value: "100p" }, 1)
    .w([1, -1], [-2, -1])
    .w([-2, -1], [-2, -5], [2, -5])
    .w([2, -5], [2, -9])
    .w([6, -5], [8, -5], [8, 0], [7, 0])
    .w([6, -9], [8, -9], [8, -5])
    .src("V", "VIN", -10, 7, sin("1m", "1k"))
    .p("R", "RS", -7, 5, { value: "10k" }, 1)
    .w([-10, 5], [-9, 5])
    .w([1, 1], [0, 1], [0, 5], [-5, 5])
    .gnd(-10, 9)
    .net("in", -10, 5, true)
    .net("out", 8, 0)
    .net("vcc", 4, -2)
    .net("vee", 4, 2);
  supplies(e, 14, 0);
  add("21-bruit-preampli", e.doc("Bruit d'un préampli (gain 101)", "Source de 10 kΩ : son bruit thermique √(4kTR) ≈ 12,9 nV/√Hz domine. ONOISE = bruit en sortie, INOISE = ramené en entrée. Change RS ou la bande pour voir l'effet sur nrms.", {
    mode: "noise",
    ac: ["10", "1meg", "50"],
    noise: ["out", "", "VIN"],
    rowsTran: [["V(out)", 1]],
    measNoise: ["nrms(ONOISE)", "nrms(ONOISE, 20, 20k)", "at(INOISE, 1k)"],
    rowsAc: [["db(V(out)/V(in))", 1]],
    measAc: ["bw(V(out)/V(in))"],
  }));
}


{
  const n = 5;
  const Lr = 0.5;
  const fc = 1e6;
  const R0 = 50;
  const beta = Math.log(1 / Math.tanh(Lr / 17.37));
  const gam = Math.sinh(beta / (2 * n));
  const a = (k: number) => Math.sin(((2 * k - 1) * Math.PI) / (2 * n));
  const b = (k: number) => gam ** 2 + Math.sin((k * Math.PI) / n) ** 2;
  const g: number[] = [(2 * a(1)) / gam];
  for (let k = 2; k <= n; k++) g.push((4 * a(k - 1) * a(k)) / (b(k - 1) * g[k - 2]));
  const w = 2 * Math.PI * fc;
  const eng = (v: number, u: string) => {
    const pre: [number, string][] = [[1e-12, "p"], [1e-9, "n"], [1e-6, "u"], [1e-3, "m"], [1, ""]];
    let [m, sfx] = pre[0];
    for (const [k, s2] of pre) if (v >= k) [m, sfx] = [k, s2];
    return `${Number((v / m).toPrecision(6))}${sfx}${u}`;
  };
  const C = (gk: number) => eng(gk / (w * R0), "");
  const L = (gk: number) => eng((gk * R0) / w, "");
  const e = new Ex();
  e.src("V", "VIN", -12, 4, { dc: "0", ac: "1", wave: "pulse", pulse: { v1: "0", v2: "1", td: "1u", tr: "1n", tf: "1n", pw: "10u", per: "20u" } })
    .gnd(-12, 6)
    .p("R", "RS", -9, 2, { value: "50" }, 1)
    .w([-12, 2], [-11, 2])
    .p("C", "C1", -5, 4, { value: C(g[0]) })
    .gnd(-5, 6)
    .w([-7, 2], [-5, 2], [-3, 2])
    .p("L", "L2", -1, 2, { value: L(g[1]) }, 1)
    .p("C", "C3", 3, 4, { value: C(g[2]) })
    .gnd(3, 6)
    .w([1, 2], [3, 2], [5, 2])
    .p("L", "L4", 7, 2, { value: L(g[3]) }, 1)
    .p("C", "C5", 11, 4, { value: C(g[4]) })
    .gnd(11, 6)
    .p("R", "RL", 15, 4, { value: "50" })
    .gnd(15, 6)
    .w([9, 2], [11, 2], [15, 2])
    .net("in", -12, 2, true)
    .net("out", 15, 2);
  add("22-chebyshev-ordre5-pozar", e.doc("Chebyshev 0,5 dB, 5e ordre, ladder LC 50 Ω", `Filtre de référence (Pozar, Microwave Engineering, table des prototypes ; Matthaei-Young-Jones) : g = ${g.map((x) => x.toFixed(4)).join(", ")}, fc = 1 MHz, R0 = 50 Ω. Attendu : ondulation 0,5 dB, −3 dB à 1,0593 MHz, −42,0 dB à 2 MHz. 2·V(out)/V(in) compense le diviseur 50/50.`, {
    mode: "ac",
    ac: ["10k", "10meg", "200"],
    tran: ["12u", "5n"],
    rowsAc: [["db(2*V(out)/V(in))", 1], ["gd(V(out)/V(in))", 2]],
    rowsTran: [["V(in)", 1], ["V(out)", 1]],
    measAc: [
      "cross(db(2*V(out)/V(in)), -3)",
      "at(db(2*V(out)/V(in)), 809.017k)",
      "at(db(2*V(out)/V(in)), 587.785k)",
      "at(db(2*V(out)/V(in)), 309.017k)",
      "at(db(2*V(out)/V(in)), 2meg)",
      "at(db(2*V(out)/V(in)), 3meg)",
      "at(gd(V(out)/V(in)), 10k)",
      "at(gd(V(out)/V(in)), 950k)",
    ],
    measTran: ["max(V(out))", "xmax(V(out))", "at(V(out), 10u)"],
  }));
}

const outDir = join(ROOT, "examples");
mkdirSync(outDir, { recursive: true });
let bad = 0;
for (const [file, d] of EXAMPLES) {
  const res: string[] = [];
  for (const mode of ["tran", "ac", "dc", "noise"] as const) {
    if (mode !== "tran" && (d.analysis.meas[mode] ?? []).length === 0 && (d.analysis.rows[mode] ?? []).length === 0) continue;
    if (mode === "tran" && d.analysis.mode === "dc" && d.analysis.rows.tran.length === 0) continue;
    const n = netlistOf(d, mode) as any;
    const errs = [...n.errors, ...Object.values(n.rowErrors ?? {})];
    if (errs.length) {
      res.push(`${mode}: ERREURS ${errs.join(" | ")}`);
      bad++;
      continue;
    }
    const r = simulateNetlist(n.lines, undefined, 200, n.exprs);
    if (!r.ok) {
      res.push(`${mode}: ÉCHEC ${r.error}`);
      bad++;
      continue;
    }
    const meas = (r.meas ?? []).map((m: any) => `${m.expr}=${m.value === null ? "ERR " + m.error : Number(m.value).toPrecision(4)}`);
    if ((r.meas ?? []).some((m: any) => m.value === null)) bad++;
    const warn = n.warnings.length ? ` ⚠ ${n.warnings.join("; ")}` : "";
    res.push(`${mode}: ${meas.join("  ")}${warn}`);
  }
  writeFileSync(join(outDir, `${file}.fsp.json`), JSON.stringify(d, null, 2));
  console.log(`${file}\n  ${res.join("\n  ")}`);
}
console.log(bad ? `\n${bad} problème(s)` : `\n${EXAMPLES.length} exemples OK`);
process.exit(bad ? 1 : 0);
