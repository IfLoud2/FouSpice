import { readFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { exampleDoc, Doc, uid, Part, Pt, pinsOf, defaultSrc, Kind, Rot } from "../src/model";
import { parseLib, BUILTINS } from "../src/library";
import { loadDoc, netlistOf, simulateNetlist } from "./fsp";
import { TEMP_PART, applyStep, planSteps, stepValues } from "../src/stepping";
import { verify as verifyCheb } from "./verify-chebyshev";
import { parseTol, planCorners, planMc, planSens, stats } from "../src/montecarlo";
import { topology } from "../src/netlist";
import { parsePwl } from "../src/pwl";

let fails = 0;
const check = (name: string, cond: boolean, info = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info ? "  " + info : ""}`);
  if (!cond) fails++;
};

const doc = exampleDoc();
const nl = netlistOf(doc, "tran");
check("netlist sans erreur", nl.errors.length === 0, nl.errors.join("; "));
check("netlist contient R1 C1 V1", ["R1 ", "C1 ", "V1 "].every((p) => nl.lines.some((l) => l.startsWith(p))));
check("2 sondes -> .save", nl.lines.some((l) => l.startsWith(".save") && l.split(" ").length === 3));

const tran = simulateNetlist(nl.lines);
check("transitoire ok", tran.ok === true, tran.error ?? "");
const out = tran.vectors?.find((v: any) => v.name === "out");
const expected = 1 / Math.sqrt(1 + (2 * Math.PI * 1e3 * 1e3 * 100e-9) ** 2);
check("amplitude RC à 1 kHz", out && Math.abs(out.max - expected) < 0.03, `max=${out?.max?.toFixed(3)} attendu≈${expected.toFixed(3)}`);

const dir = mkdtempSync(join(tmpdir(), "fspice-test-"));
const csv = join(dir, "ac.csv");
const ac = simulateNetlist(netlistOf(doc, "ac").lines, csv, 4000);
check("AC ok", ac.ok === true, ac.error ?? "");
const rows = readFileSync(csv, "utf8").trim().split("\n").slice(1).map((r) => r.split(",").map(Number));
const hdr = readFileSync(csv, "utf8").split("\n")[0].split(",");
const iDb = hdr.indexOf("db:out");
const fc = rows.find((r) => r[iDb] <= -3.0103)?.[0] ?? NaN;
const fcTh = 1 / (2 * Math.PI * 1e3 * 100e-9);
check("fréquence de coupure -3 dB", Math.abs(fc - fcTh) / fcTh < 0.08, `fc=${fc.toFixed(0)} Hz théorie=${fcTh.toFixed(0)} Hz`);

const bad: Doc = { ...doc, parts: doc.parts.filter((p) => p.kind !== "GND") };
check("erreur si pas de masse", netlistOf(bad, "tran").errors.some((e) => e.includes("masse")));

const dup: Doc = { ...doc, parts: [...doc.parts, { ...doc.parts[1], id: uid(), x: 20 }] };
check("erreur si nom en double", netlistOf(dup, "tran").errors.some((e) => e.includes("double")));

const op = simulateNetlist(netlistOf({ ...doc, parts: doc.parts.map((p) => (p.src ? { ...p, src: { ...p.src, dc: "5" } } : p)) }, "op").lines);
check("point de fonctionnement DC", op.ok && Math.abs((op.op?.out ?? 0) - 5) < 1e-6, `V(out)=${op.op?.out}`);

const pt = netlistOf(doc, "tran") as any;
const tm = simulateNetlist(pt.lines, undefined, 400, pt.exprs);
const ppv = tm.meas?.find((m: any) => m.expr === "pp(V(out))")?.value;
check("mesure pp(V(out))", Math.abs(ppv - 2 * expected) < 0.06, `pp=${ppv?.toFixed(3)}`);
const fq = tm.meas?.find((m: any) => m.expr === "freq(V(out))")?.value;
check("mesure freq(V(out))", Math.abs(fq - 1000) < 5, `f=${fq?.toFixed(1)} Hz`);
const pa = netlistOf(doc, "ac") as any;
const am = simulateNetlist(pa.lines, undefined, 400, pa.exprs);
const bw = am.meas?.find((m: any) => m.expr.startsWith("bw("))?.value;
check("mesure bw(V(out)/V(in))", Math.abs(bw - fcTh) / fcTh < 0.01, `bw=${bw?.toFixed(1)} Hz`);
const ph = am.meas?.find((m: any) => m.expr.startsWith("at(ph"))?.value;
const phTh = -Math.atan(1000 / fcTh) * 180 / Math.PI;
check("mesure phase à 1 kHz", Math.abs(ph - phTh) < 0.5, `ph=${ph?.toFixed(2)}° théorie=${phTh.toFixed(2)}°`);
const bad2 = { ...doc, analysis: { ...doc.analysis, meas: { ...doc.analysis.meas, tran: [{ id: "x", expr: "pp(V(nulle))" }] } } };
check("nœud inconnu signalé", Object.values((netlistOf(bad2, "tran") as any).rowErrors).some((e: any) => String(e).includes("inconnu")));

const sv = (c: any) => stepValues({ ...doc.analysis.step, ...c }).values;
check("balayage liste", sv({ mode: "list", list: "1k, 2.2k 4.7k" }).join() === "1000,2200,4700");
check("balayage linéaire", sv({ mode: "lin", from: "1k", to: "5k", by: "1k" }).length === 5);
const lg = sv({ mode: "log", from: "10", to: "1k", count: "3" });
check("balayage log", lg.length === 3 && Math.abs(lg[1] - 100) < 1e-9);
const st = applyStep(doc, { ...doc.analysis.step, part: "V1", param: "freq" }, 2000) as any;
check("balayage sur la fréquence de V1", st.parts.find((p: any) => p.name === "V1").src.sin.freq === "2000");
const sd = { ...doc, analysis: { ...doc.analysis, step: { ...doc.analysis.step, on: true, part: "R1", mode: "list", list: "1k, 2k" } } };
const spl = planSteps(sd as any, topology(sd as any), "ac");
const bws = spl.netlists.map((nl) => simulateNetlist(nl, undefined, 400, spl.base.exprs).meas?.find((m: any) => m.expr.startsWith("bw("))?.value);
check("balayage R1 : bw divisée par 2", Math.abs(bws[0] / bws[1] - 2) < 0.01, `bw=${bws.map((b: number) => b?.toFixed(0)).join(" / ")} Hz`);

function build() {
  const parts: Part[] = [];
  const wires: { id: string; a: Pt; b: Pt }[] = [];
  const add = (kind: Kind, name: string, x: number, y: number, extra: Partial<Part> = {}, rot: Rot = 0) => {
    const p: Part = { id: uid(), kind, name, x, y, rot, value: "", ...extra };
    parts.push(p);
    return p;
  };
  const pin = (p: Part, i: number) => pinsOf(p)[i];
  const w = (a: Pt, b: Pt) => wires.push({ id: uid(), a, b });
  const doc = (mode: "tran" | "ac" = "tran", meas: string[] = [], tstop = "3m", library: any[] = []): Doc => ({
    ...exampleDoc(),
    library,
    parts,
    wires,
    probes: [],
    analysis: {
      ...exampleDoc().analysis,
      mode,
      tran: { tstop, tstep: "1u", tstart: "0" },
      ac: { fstart: "10", fstop: "100meg", ppd: "50" },
      rows: { tran: [], ac: [] },
      meas: { tran: mode === "tran" ? meas.map((e) => ({ id: uid(), expr: e })) : [], ac: mode === "ac" ? meas.map((e) => ({ id: uid(), expr: e })) : [] },
    },
  });
  return { add, pin, w, doc, parts };
}

function measOf(d: Doc, mode: "tran" | "ac") {
  const n = netlistOf(d, mode) as any;
  if (n.errors.length) return { errors: n.errors, lines: n.lines };
  const r = simulateNetlist(n.lines, undefined, 400, n.exprs);
  return { r, lines: n.lines, get: (e: string) => r.meas?.find((m: any) => m.expr === e)?.value };
}

function invAmp(model: string, amp = "1", library: any[] = []) {
  const b = build();
  const vin = b.add("V", "VIN", -10, 0, { src: { ...defaultSrc("V"), dc: "0", ac: "1", sin: { off: "0", amp, freq: "1k" } } });
  const vcc = b.add("V", "VCC", 20, 0, { src: { ...defaultSrc("V"), dc: "15", ac: "0", wave: "none" } });
  const vee = b.add("V", "VEE", 24, 0, { src: { ...defaultSrc("V"), dc: "15", ac: "0", wave: "none" } });
  const r1 = b.add("R", "R1", -4, -1, { value: "1k" }, 1);
  const r2 = b.add("R", "R2", 0, -5, { value: "10k" }, 1);
  const u = b.add("OPAMP", "U1", 4, 0, { model });
  const g1 = b.add("GND", "", -10, 4);
  const g2 = b.add("NET", "in", -10, -2);
  const g3 = b.add("NET", "out", 7, 0);
  b.add("NET", "vcc", 20, -2);
  b.add("NET", "vee", 24, 2);
  b.add("NET", "vcc", 4, -2);
  b.add("NET", "vee", 4, 2);
  b.add("GND", "", 20, 2);
  b.add("GND", "", 24, -2);
  b.w(b.pin(vin, 1), b.pin(g1, 0));
  b.w(b.pin(vin, 0), b.pin(g2, 0));
  b.w(b.pin(g2, 0), b.pin(r1, 1));
  b.w(b.pin(r1, 0), b.pin(u, 1));
  b.w(b.pin(u, 1), b.pin(r2, 1));
  b.w(b.pin(r2, 0), b.pin(u, 4));
  b.w(b.pin(u, 4), b.pin(g3, 0));
  const gp = b.add("GND", "", 0, 4);
  b.w(b.pin(u, 0), b.pin(gp, 0));
  return b.doc;
}

{
  const d = invAmp("TL072")("tran", ["pp(V(out))"]);
  const m = measOf(d, "tran");
  check("ampli inverseur TL072 : gain 10 en transitoire", !!m.get && Math.abs(m.get("pp(V(out))") - 20) < 0.3, `pp=${m.get?.("pp(V(out))")?.toFixed(2)} ${m.errors ?? ""} ${m.r?.error ?? ""}`);
  const a = invAmp("TL072")("ac", ["at(db(V(out)), 1k)", "bw(V(out))"]);
  const ma = measOf(a, "ac");
  const bw = ma.get?.("bw(V(out))");
  check("ampli inverseur TL072 : 20 dB et bande ≈ 3 MHz/11", Math.abs(ma.get?.("at(db(V(out)), 1k)") - 20) < 0.2 && bw > 2e5 && bw < 3.5e5, `G=${ma.get?.("at(db(V(out)), 1k)")?.toFixed(2)} dB bw=${(bw / 1e3)?.toFixed(0)} kHz`);
  const sat = measOf(invAmp("TL072", "3")("tran", ["max(V(out))"]), "tran");
  check("TL072 sature près des rails (±15 V)", sat.get?.("max(V(out))") > 12.5 && sat.get?.("max(V(out))") < 14.5, `max=${sat.get?.("max(V(out))")?.toFixed(2)} V`);
  const id = measOf(invAmp("IDEAL")("ac", ["at(db(V(out)), 1k)"]), "ac");
  check("ampli-op idéal : 20 dB", Math.abs(id.get?.("at(db(V(out)), 1k)") - 20) < 0.01, `G=${id.get?.("at(db(V(out)), 1k)")?.toFixed(3)} dB`);
  const lm = measOf(invAmp("LM358")("ac", ["bw(V(out))"]), "ac");
  check("LM358 plus lent que TL072", lm.get?.("bw(V(out))") < bw / 3, `bw=${(lm.get?.("bw(V(out))") / 1e3)?.toFixed(0)} kHz`);
  const txt = BUILTINS.find((x) => x.name === "TL072")!.text.replace(/OA_TL072/g, "MYAMP").replace("Rin inp inn 1e12", "Rin inp inn\n+ 1e12");
  const parsed = parseLib("* mon fichier\n" + txt + "\n.model MYQ NPN(Is=1e-14\n+ Bf=200)\n");
  check("import .lib : subckt 5 broches + .model avec continuation", parsed.entries.length === 2 && parsed.entries[0].pins?.length === 5 && parsed.entries[1].type === "NPN", JSON.stringify(parsed.entries.map((e) => e.name)));
  const libDoc = invAmp("MYAMP", "1", [{ id: "f1", file: "my.lib", text: "* mon fichier\n" + txt, entries: parsed.entries }])("ac", ["at(db(V(out)), 1k)"], "3m", [{ id: "f1", file: "my.lib", text: "* mon fichier\n" + txt, entries: parsed.entries }]);
  const ml = measOf(libDoc, "ac");
  check("ampli-op importé depuis un .lib", Math.abs(ml.get?.("at(db(V(out)), 1k)") - 20) < 0.2, `G=${ml.get?.("at(db(V(out)), 1k)")?.toFixed(2)} dB ${ml.errors ?? ""} ${ml.r?.error ?? ""}`);
}

{
  const b = build();
  const vcc = b.add("V", "VCC", -8, 0, { src: { ...defaultSrc("V"), dc: "12", ac: "0", wave: "none" } });
  const rc = b.add("R", "RC", 0, -4, { value: "1k" });
  const rb = b.add("R", "RB", -4, -4, { value: "200k" });
  const q = b.add("Q", "Q1", 0, 2, { model: "2N2222" });
  b.add("GND", "", -8, 2);
  b.add("GND", "", 0, 4);
  b.add("NET", "vcc", -8, -2);
  b.add("NET", "vcc", 0, -6);
  b.add("NET", "vcc", -4, -6);
  b.add("NET", "c", 0, -2);
  b.add("NET", "b", -4, -2);
  b.w(b.pin(rb, 1), b.pin(q, 1));
  b.w({ x: 0, y: -2 }, b.pin(q, 0));
  const op = simulateNetlist((netlistOf(b.doc("tran"), "op") as any).lines);
  const vce = op.op?.c;
  const vbe = op.op?.b;
  check("étage émetteur commun 2N2222 (point de repos)", vbe > 0.55 && vbe < 0.8 && vce > 0.5 && vce < 11, `VBE=${vbe?.toFixed(3)} V VCE=${vce?.toFixed(2)} V`);
}

{
  const mk = (vg: string) => {
    const b = build();
    b.add("V", "VDD", 8, 0, { src: { ...defaultSrc("V"), dc: "10", ac: "0", wave: "none" } });
    const vgs = b.add("V", "VG", -14, 4, { src: { ...defaultSrc("V"), dc: vg, ac: "0", wave: "none" } });
    const rl = b.add("R", "RL", 0, -4, { value: "10" });
    const m = b.add("M", "M1", 0, 2, { model: "IRF540" });
    b.add("GND", "", 8, 2);
    b.add("GND", "", 0, 4);
    b.add("GND", "", -14, 6);
    b.add("NET", "vdd", 8, -2);
    b.add("NET", "vdd", 0, -6);
    b.add("NET", "d", 0, -2);
    b.w(b.pin(vgs, 0), b.pin(m, 1));
    b.w(b.pin(rl, 1), b.pin(m, 0));
    return simulateNetlist((netlistOf(b.doc("tran"), "op") as any).lines).op?.d;
  };
  const on = mk("10");
  const off = mk("0");
  check("MOSFET IRF540 en commutation", on < 0.5 && off > 9.9, `Vds(on)=${on?.toFixed(3)} V Vds(off)=${off?.toFixed(2)} V`);
}


const interpOf = (file: string, mode: "tran" | "ac" | "dc", k = 0, imode = "auto") => {
  const d = loadDoc(join("examples", file));
  const p = netlistOf(d, mode) as any;
  const r = simulateNetlist(p.lines, undefined, 400, p.exprs, { expr: p.exprs.traces[k], mode: imode });
  return r.interp ?? { error: r.error };
};
const fact = (r: any, start: string) => r.facts?.find((f: any) => f.label.startsWith(start))?.value;
const i1 = interpOf("01-filtre-rc-passe-bas.fsp.json", "ac");
check("interp RC : passe-bas 1er ordre", i1.kind === "lowpass" && /1er/.test(i1.title), i1.title ?? i1.error);
check("interp RC : fc", Math.abs(fact(i1, "Coupure") - fcTh) / fcTh < 0.02, `fc=${fact(i1, "Coupure")?.toFixed(0)}`);
const i1t = interpOf("01-filtre-rc-passe-bas.fsp.json", "tran", 1);
check("interp RC tran : sinus 1 kHz", i1t.kind === "periodic" && Math.abs(fact(i1t, "Fréquence") - 1000) < 10, `${i1t.title} f=${fact(i1t, "Fréquence")?.toFixed(1)}`);
const i3 = interpOf("03-rlc-serie-resonance.fsp.json", "ac");
check("interp RLC : reconnu", ["bandpass", "lowpass", "highpass"].includes(i3.kind), `${i3.kind} ${i3.title} Q=${fact(i3, "Facteur")?.toFixed(2)}`);
const i6 = interpOf("06-sallen-key-passe-bas.fsp.json", "ac");
check("interp Sallen-Key : 2e ordre, Q≈0,707", i6.kind === "lowpass" && /2e/.test(i6.title) && Math.abs(fact(i6, "Facteur de qualité") - 0.707) < 0.1, `${i6.title} Q=${fact(i6, "Facteur de qualité")?.toFixed(3)}`);
const i4 = interpOf("04-ampli-inverseur-tl072.fsp.json", "ac");
check("interp TL072 : gain 20 dB inverseur", Math.abs(fact(i4, "Gain") - 20) < 0.5, `${i4.title} G=${fact(i4, "Gain")?.toFixed(2)}`);
const i13 = interpOf("13-gain-de-boucle-dephasage-rc.fsp.json", "ac", 0, "loop");
check("interp boucle : marges", Math.abs(fact(i13, "Marge de gain") - 9.25) < 0.3 && Math.abs(fact(i13, "Marge de phase") - 34.4) < 1.5, `MG=${fact(i13, "Marge de gain")?.toFixed(2)} Mφ=${fact(i13, "Marge de phase")?.toFixed(1)}`);
const i3t = interpOf("03-rlc-serie-resonance.fsp.json", "tran", 1);
check("interp RLC échelon : ζ ≈ 0,16", i3t.kind === "step" && Math.abs(fact(i3t, "Amortissement") - 0.158) < 0.03, `ζ=${fact(i3t, "Amortissement")?.toFixed(3)}`);
const i14 = interpOf("14-caracteristique-diode.fsp.json", "dc");
check("DC diode : exponentielle, V(1 mA) ≈ 0,58 V", i14.kind === "dc-exp" && Math.abs(fact(i14, "Tension à 1 mA") - 0.585) < 0.03, `${i14.title} V=${fact(i14, "Tension à 1 mA")?.toFixed(3)}`);
const i4d = interpOf("04-ampli-inverseur-tl072.fsp.json", "dc");
check("DC ampli inverseur : gain −10, saturation", i4d.kind === "dc-sat" && Math.abs(fact(i4d, "Gain") + 10) < 0.2, `${i4d.title} G=${fact(i4d, "Gain")?.toFixed(2)}`);
{
  const d15 = loadDoc(join("examples", "15-reseau-caracteristiques-2n2222.fsp.json"));
  const sp = planSteps(d15, topology(d15), "dc");
  const ic = sp.netlists.map((nl) => simulateNetlist(nl, undefined, 200, { ...sp.base.exprs, meas: ["at(I(Q1), 5)"] }).meas?.[0]?.value);
  check("DC + paramètre : 5 courbes, Ic croît avec IB", ic.length === 5 && ic.every((v: number, i: number) => i === 0 || v > ic[i - 1]), ic.map((v: number) => (v * 1e3).toFixed(2)).join(" / ") + " mA");
  const i15 = interpOf("15-reseau-caracteristiques-2n2222.fsp.json", "dc");
  check("DC transistor : coude détecté", i15.kind === "dc-knee", i15.title);
}
{
  const csv = "temps;tension\n0;0\n0,001m;1\n1m;1\n1,001m;0\n2m;0";
  const pp = parsePwl(csv);
  check("PWL : CSV ; et virgule décimale", !pp.error && pp.pts.length === 5 && Math.abs(pp.pts[1][0] - 1e-6) < 1e-12, `${pp.pts.length} pts ${pp.error ?? ""}`);
  check("PWL : temps décroissant refusé", !!parsePwl("0 0\n2m 1\n1m 0").error);
  const dp = { ...doc, parts: doc.parts.map((p) => (p.name === "V1" ? { ...p, src: { ...p.src!, wave: "pwl" as const, pwl: { text: csv, repeat: true } } } : p)) };
  const np = netlistOf(dp, "tran") as any;
  check("PWL : netlist", np.errors.length === 0 && np.lines.some((l: string) => l.includes("PWL(") ) && np.lines.some((l: string) => l.includes("r=0")), np.errors.join("; "));
  const rp = simulateNetlist(np.lines, undefined, 400, { traces: [], meas: ["at(V(out), 0.95m)", "at(V(out), 1.95m)", "at(V(out), 2.95m)"], refs: np.exprs.refs });
  const [a1, a2, a3] = (rp.meas ?? []).map((m: any) => m.value);
  check("PWL : RC suit l'impulsion et se répète", a1 > 0.99 && a2 < 0.01 && a3 > 0.99, `${a1?.toFixed(3)} / ${a2?.toFixed(3)} / ${a3?.toFixed(3)}`);
}
{
  const d4 = loadDoc(join("examples", "04-ampli-inverseur-tl072.fsp.json"));
  const mk = (amp: string) => {
    const d = { ...d4, parts: d4.parts.map((p) => (p.name === "VIN" ? { ...p, src: { ...p.src!, sin: { ...p.src!.sin, amp } } } : p)) };
    const n = netlistOf(d, "tran") as any;
    const r = simulateNetlist(n.lines, undefined, 200, { traces: [], meas: ["thd(V(out), 1m)", "fund(V(out), 1m)"], refs: n.exprs.refs });
    return (r.meas ?? []).map((m: any) => m.value);
  };
  const [thdLin, f1] = mk("0.5");
  const [thdSat] = mk("2");
  check("FFT : ampli linéaire, THD faible", thdLin < 0.5 && Math.abs(f1 - 1000) < 5, `THD=${thdLin?.toFixed(3)} % f=${f1?.toFixed(1)}`);
  check("FFT : ampli saturé, THD forte", thdSat > 5, `THD=${thdSat?.toFixed(1)} %`);
}
{
  const ctrl = (kind: Kind, value: string) => {
    const b = build();
    b.add("V", "V1", 0, 0, { src: { ...defaultSrc("V"), dc: "1", ac: "1", wave: "none" } });
    b.add("GND", "", 0, 2);
    b.w({ x: 0, y: -2 }, { x: 3, y: -2 });
    b.w({ x: 3, y: -2 }, { x: 3, y: -1 });
    b.add("R", "R0", 3, 3, { value: "1k" });
    b.add("GND", "", 3, 5);
    b.add(kind, `${kind}1`, 6, 0, { value });
    b.add("GND", "", 6, 2);
    b.w({ x: 6, y: -2 }, { x: 10, y: -2 });
    b.add("R", "RL", 10, 0, { value: "1k" });
    b.add("GND", "", 10, 2);
    b.add("NET", "o", 10, -2);
    const d = b.doc("tran", ["avg(V(o))"], "1m");
    const m = measOf(d, "tran") as any;
    return m.errors ? NaN : m.get("avg(V(o))");
  };
  const e = ctrl("E", "10"), g = ctrl("G", "1m"), f = ctrl("F", "10"), h = ctrl("H", "1k");
  check("Source E (gain 10)", Math.abs(e - 10) < 1e-3, `V(o)=${e}`);
  check("Source G (1 mS)", Math.abs(g + 1) < 1e-3, `V(o)=${g}`);
  check("Source F (×10, 1 mA mesuré)", Math.abs(Math.abs(f) - 10) < 1e-2, `V(o)=${f}`);
  check("Source H (1 kΩ, 1 mA mesuré)", Math.abs(Math.abs(h) - 1) < 1e-3, `V(o)=${h}`);
  const tf = (value: string, mode: "tran" | "ac", meas: string, wave: "none" | "pulse" = "none") => {
    const b = build();
    b.add("V", "V1", 0, 0, { src: { ...defaultSrc("V"), dc: "0", ac: "1", wave, pulse: { v1: "0", v2: "1", td: "0", tr: "1n", tf: "1n", pw: "1", per: "2" } } });
    b.add("GND", "", 0, 2);
    b.add("NET", "a", 0, -2);
    b.w({ x: 0, y: -2 }, { x: 3, y: -2 });
    b.w({ x: 3, y: -2 }, { x: 3, y: 0 });
    b.add("TF", "TF1", 6, 0, { value });
    b.add("R", "RL", 9, 2, { value: "1k" });
    b.add("GND", "", 9, 4);
    b.add("NET", "o", 9, 0);
    const d = b.doc(mode, [meas], "5m");
    d.analysis.ac = { fstart: "1", fstop: "1meg", ppd: "100" };
    const m = measOf(d, mode) as any;
    return m.errors ? m.errors.join(";") : m.get(meas);
  };
  const bw = tf("1/(1+s/6283.185)", "ac", "bw(V(o)/V(a))");
  check("Bloc H(s) 1er ordre : fc = 1 kHz", Math.abs(bw - 1000) < 5, `fc=${bw}`);
  const w0 = 2 * Math.PI * 1000;
  const pk = tf(`${w0 * w0}/(s^2+${w0 / 2}*s+${w0 * w0})`, "tran", "max(V(o))", "pulse");
  check("Bloc H(s) 2e ordre Q=2 : dépassement 44 %", Math.abs(pk - 1.444) < 0.01, `max=${pk}`);
  const pid = tf("2+100/s", "tran", "at(V(o), 4m)", "pulse");
  check("Bloc H(s) PI (2 + 100/s) : rampe", Math.abs(pid - (2 + 0.4)) < 0.01, `V(4ms)=${pid}`);
  check("Bloc H(s) impropre refusé", String(tf("s", "ac", "max(V(o))")).includes("impropre"));
}
{
  const ex = (file: string, mode: "tran" | "ac") => {
    const d = loadDoc(join("examples", file));
    const n = netlistOf(d, mode) as any;
    if (n.errors.length) return { err: n.errors.join("; "), m: [] as number[] };
    const r = simulateNetlist(n.lines, undefined, 200, n.exprs);
    return { err: r.ok ? "" : r.error, m: (r.meas ?? []).map((x: any) => x.value) };
  };
  const a16 = ex("16-asservissement-moteur.fsp.json", "tran");
  check("Asservissement : dépassement ≈ 30 %, erreur nulle", Math.abs(a16.m[0] - 1.3) < 0.03 && Math.abs(a16.m[1] - 1) < 0.01, `${a16.err} max=${a16.m[0]} final=${a16.m[1]}`);
  const b16 = ex("16-asservissement-moteur.fsp.json", "ac");
  const th = 180 - 90 - (Math.atan(0.05 * 2 * Math.PI * b16.m[1]) * 180) / Math.PI;
  check("Asservissement : marge de phase = théorie", Math.abs(b16.m[0] - th) < 0.5 && Math.abs(b16.m[0] - 38.7) < 1.5, `Mφ=${b16.m[0]?.toFixed(2)} théorie=${th.toFixed(2)}`);
  const a17 = ex("17-trigger-de-schmitt.fsp.json", "tran");
  check("Comparateur : hystérésis ±0,5 V", Math.abs(a17.m[0]) < 0.05 && Math.abs(a17.m[1] - 5) < 0.05, `${a17.err} ${a17.m.join(" / ")}`);
  const a18 = ex("18-modulation-am-source-b.fsp.json", "tran");
  check("Source B : modulation AM (crête 1,5 V)", Math.abs(a18.m[0] - 1.5) < 0.02, `${a18.err} max=${a18.m[0]}`);
  const a19 = ex("19-hacheur-buck.fsp.json", "tran");
  check("Interrupteur commandé : buck 12 V → ≈ 5,8 V", a19.m[0] > 5.3 && a19.m[0] < 6.1 && a19.m[1] > 12, `${a19.err} Vout=${a19.m[0]} pp(sw)=${a19.m[1]}`);
}
const i7 = interpOf("07-redresseur-simple-alternance.fsp.json", "tran", 1);
check("interp redresseur : périodique", i7.kind === "periodic", `${i7.title}`);

{
  const base = () => loadDoc(join("examples", "01-filtre-rc-passe-bas.fsp.json"));
  const runAll = (nls: string[][], exprs: any) => nls.map((nl) => simulateNetlist(nl, undefined, 200, exprs));
  const nd = base();
  nd.analysis.mode = "noise";
  nd.analysis.noise = { out: "out", ref: "", src: "V1" };
  nd.analysis.meas.noise = [{ id: uid(), expr: "nrms(ONOISE)" }];
  const nn = netlistOf(nd, "noise") as any;
  const nr = simulateNetlist(nn.lines, undefined, 200, nn.exprs);
  const kTC = Math.sqrt((1.380649e-23 * 300.15) / 100e-9);
  const vn = nr.meas?.[0]?.value;
  check("Bruit RC : nrms(ONOISE) = √(kT/C)", nr.ok && nn.lines.some((l: string) => l.startsWith(".noise v(out) V1")) && Math.abs(vn / kTC - 1) < 0.03, `${nr.error ?? ""} ${vn} vs ${kTC}`);
  check("Bruit RC : traces ONOISE/INOISE par défaut", nn.traces.length === 2 && nr.kind === "noise", nn.traces.map((t: any) => t.expr).join(","));
  nd.analysis.temp = "126.85";
  const nh = netlistOf(nd, "noise") as any;
  const vh = simulateNetlist(nh.lines, undefined, 200, nh.exprs).meas?.[0]?.value;
  check("Température : .temp et bruit ∝ √T", nh.lines.includes(".temp 126.85") && Math.abs(vh / vn - Math.sqrt(400 / 300.15)) < 0.01, `${vh / vn}`);
  const td = base();
  td.analysis.mode = "ac";
  td.analysis.step = { ...td.analysis.step, on: true, part: TEMP_PART, param: "temp", mode: "list", list: "-40, 27, 125" };
  const ts = planSteps(td, topology(td), "ac");
  check("Balayage température : 3 netlists .temp", ts.netlists.length === 3 && ts.netlists[0].includes(".temp -40") && !ts.netlists[1].some((l) => l.startsWith(".temp")) && ts.labels[2].startsWith("T="), ts.labels.join(","));

  const md = base();
  md.analysis.mode = "ac";
  md.analysis.meas.ac = [{ id: uid(), expr: "bw(V(out)/V(in))" }];
  md.parts = md.parts.map((p) => (p.name === "R1" ? { ...p, tol: "5%" } : p.name === "C1" ? { ...p, tol: "10%" } : p));
  md.analysis.mc = { on: true, kind: "mc", runs: "60", dist: "gauss", seed: "7", deftol: "" };
  const mp = planMc(md, topology(md), "ac");
  const fc = 1 / (2 * Math.PI * 1e3 * 100e-9);
  const mr = runAll(mp.netlists, mp.base.exprs).map((r) => r.meas?.[0]?.value as number);
  const ms = stats(mr)!;
  const sdTh = Math.sqrt((0.05 / 3) ** 2 + (0.1 / 3) ** 2);
  check("Monte Carlo : 60 tirages, nominal = fc", mp.netlists.length === 60 && Math.abs(mr[0] / fc - 1) < 0.01, `${mr[0]}`);
  check("Monte Carlo : σ relatif ≈ théorie (3,7 %)", Math.abs(ms.sd / ms.mean / sdTh - 1) < 0.3 && Math.abs(ms.mean / fc - 1) < 0.02, `σ=${((ms.sd / ms.mean) * 100).toFixed(2)} % μ=${ms.mean}`);
  const mp2 = planMc(md, topology(md), "ac");
  check("Monte Carlo : graine reproductible", JSON.stringify(mp2.batch.devs) === JSON.stringify(mp.batch.devs));
  check("Tolérance : parseTol", parseTol("5%") === 0.05 && parseTol("0.01") === 0.01 && parseTol("abc") === null && parseTol("") === null);

  md.analysis.mc = { ...md.analysis.mc, kind: "wc" };
  const sp = planSens(md, topology(md), "ac");
  const sr = runAll(sp.netlists, sp.base.exprs).map((r) => r.meas?.[0]?.value as number);
  const nominal = [sr[0]];
  const sens = [sr.slice(1).map((v) => v - sr[0])];
  const cp = planCorners(md, topology(md), "ac", nominal, sens);
  const cr = runAll(cp.netlists, cp.base.exprs).map((r) => r.meas?.[0]?.value as number);
  const hi = cr[cp.batch.corners!.find((c) => c.dir === "max")!.run];
  const lo = cr[cp.batch.corners!.find((c) => c.dir === "min")!.run];
  check("Pire cas : fc max = fc/(0,95·0,9)", Math.abs(hi / (fc / (0.95 * 0.9)) - 1) < 0.01, `${hi}`);
  check("Pire cas : fc min = fc/(1,05·1,1)", Math.abs(lo / (fc / (1.05 * 1.1)) - 1) < 0.01, `${lo}`);
  check("Pire cas : sensibilités négatives (R, C ↑ ⇒ fc ↓)", sens[0].every((d) => d < 0) && cp.netlists.length === 3, sens[0].join(","));
  const ni = simulateNetlist(nn.lines, undefined, 200, nn.exprs, { expr: "ONOISE" }).interp ?? {};
  check("interp bruit : blanc filtré, coupure ≈ fc", ni.kind === "noise" && /filtré/.test(ni.title), ni.title);
}
{
  const rows = verifyCheb();
  const bad = rows.filter((r) => !(r.unit === "dB" ? Math.abs(r.fs - r.th) < 0.01 : Math.abs(r.fs / r.th - 1) < 0.002));
  check("Chebyshev 0,5 dB ordre 5 (Pozar) : Fspice = théorie (gain, −3 dB, temps de groupe, indicielle)", bad.length === 0, bad.map((r) => `${r.name} ${r.th} vs ${r.fs}`).join("; "));
}
console.log(fails ? `\n${fails} échec(s)` : "\nTout est OK");
process.exit(fails ? 1 : 0);
