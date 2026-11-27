import { join } from "node:path";
import { loadDoc, netlistOf, simulateNetlist } from "./fsp";
import { uid } from "../src/model";

type C = [number, number];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const div = (a: C, b: C): C => {
  const d = b[0] * b[0] + b[1] * b[1];
  return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d];
};
const sub = (a: C, b: C): C => [a[0] - b[0], a[1] - b[1]];
const cexp = (a: C): C => [Math.exp(a[0]) * Math.cos(a[1]), Math.exp(a[0]) * Math.sin(a[1])];

export function theory(n = 5, ripple = 0.5, fc = 1e6) {
  const eps = Math.sqrt(10 ** (ripple / 10) - 1);
  const a = Math.asinh(1 / eps) / n;
  const p: C[] = [];
  for (let k = 1; k <= n; k++) {
    const th = ((2 * k - 1) * Math.PI) / (2 * n);
    p.push([-Math.sinh(a) * Math.sin(th), Math.cosh(a) * Math.cos(th)]);
  }
  let K: C = [1, 0];
  for (const pk of p) K = mul(K, [-pk[0], -pk[1]]);
  const wc = 2 * Math.PI * fc;
  const H = (f: number): C => {
    let d: C = [1, 0];
    for (const pk of p) d = mul(d, sub([0, f / fc], pk));
    return div([0.5 * K[0], 0.5 * K[1]], d);
  };
  const db = (f: number) => {
    const h = H(f);
    return 20 * Math.log10(2 * Math.hypot(h[0], h[1]));
  };
  const gd = (f: number) => p.reduce((s, pk) => s + -pk[0] / (pk[0] ** 2 + (f / fc - pk[1]) ** 2), 0) / wc;
  const step = (t: number) => {
    let y: C = [1, 0];
    for (let k = 0; k < n; k++) {
      let den: C = p[k];
      for (let j = 0; j < n; j++) if (j !== k) den = mul(den, sub(p[k], p[j]));
      y = [y[0] + mul(div(K, den), cexp([p[k][0] * wc * t, p[k][1] * wc * t]))[0], y[1]];
    }
    return 0.5 * y[0];
  };
  const f3 = fc * Math.cosh(Math.acosh(1 / eps) / n);
  let tmax = 0;
  let ymax = 0;
  for (let t = 0; t < 10e-6; t += 1e-10) {
    const y = step(t);
    if (y > ymax) [ymax, tmax] = [y, t];
  }
  return { db, gd, step, f3, ymax, tmax };
}

export function verify() {
  const doc = loadDoc(join(import.meta.dirname, "..", "examples", "22-chebyshev-ordre5-pozar.fsp.json"));
  const th = theory();
  const freqs = [10e3, 100e3, 309.017e3, 500e3, 587.785e3, 700e3, 809.017e3, 900e3, 951.057e3, 1e6, 1.2e6, 1.5e6, 2e6, 3e6, 5e6];
  const rows: { name: string; th: number; fs: number; unit: string }[] = [];
  doc.analysis.meas.ac = [
    { id: uid(), expr: "cross(db(2*V(out)/V(in)), -3)" },
    ...freqs.map((f) => ({ id: uid(), expr: `at(db(2*V(out)/V(in)), ${f})` })),
    ...[10e3, 500e3, 950e3].map((f) => ({ id: uid(), expr: `at(gd(V(out)/V(in)), ${f})` })),
  ];
  doc.analysis.ac = { fstart: "10k", fstop: "10meg", ppd: "2000" };
  const na: any = netlistOf(doc, "ac");
  const ra = simulateNetlist(na.lines, undefined, 200, na.exprs);
  const m = (i: number) => ra.meas?.[i]?.value as number;
  rows.push({ name: "f −3 dB", th: th.f3, fs: m(0), unit: "Hz" });
  freqs.forEach((f, i) => rows.push({ name: `gain à ${f / 1e3} kHz`, th: th.db(f), fs: m(1 + i), unit: "dB" }));
  [10e3, 500e3, 950e3].forEach((f, i) => rows.push({ name: `temps de groupe à ${f / 1e3} kHz`, th: th.gd(f), fs: m(1 + freqs.length + i), unit: "s" }));
  doc.analysis.tran = { ...doc.analysis.tran, tstop: "12u", tstep: "1n" };
  doc.analysis.meas.tran = [{ id: uid(), expr: "max(V(out))" }, { id: uid(), expr: "xmax(V(out))" }, { id: uid(), expr: "at(V(out), 2.5u)" }, { id: uid(), expr: "at(V(out), 4u)" }];
  const nt: any = netlistOf(doc, "tran");
  const rt = simulateNetlist(nt.lines, undefined, 200, nt.exprs);
  const t = (i: number) => rt.meas?.[i]?.value as number;
  const t0 = 1e-6 + 0.5e-9;
  rows.push({ name: "indicielle : max", th: th.ymax, fs: t(0), unit: "V" });
  rows.push({ name: "indicielle : instant du max", th: th.tmax + t0, fs: t(1), unit: "s" });
  rows.push({ name: "indicielle à 2,5 µs", th: th.step(2.5e-6 - t0), fs: t(2), unit: "V" });
  rows.push({ name: "indicielle à 4 µs", th: th.step(4e-6 - t0), fs: t(3), unit: "V" });
  return rows;
}

if (process.argv[1]?.endsWith("verify-chebyshev.ts")) {
  const rows = verify();
  const w = Math.max(...rows.map((r) => r.name.length));
  for (const r of rows) {
    const err = r.unit === "dB" ? `${(r.fs - r.th).toFixed(4)} dB` : `${(((r.fs - r.th) / Math.abs(r.th)) * 100).toFixed(3)} %`;
    console.log(`${r.name.padEnd(w)}  théorie ${r.th.toPrecision(6).padStart(12)}  Fspice ${r.fs?.toPrecision(6).padStart(12)}  écart ${err}`);
  }
}
