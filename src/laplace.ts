import { parseSpice } from "./units";

export type Poly = number[];
export interface Rat {
  num: Poly;
  den: Poly;
}

const trim = (p: Poly): Poly => {
  const q = p.slice();
  while (q.length > 1 && Math.abs(q[q.length - 1]) === 0) q.pop();
  return q;
};
const padd = (a: Poly, b: Poly): Poly => trim(Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (a[i] ?? 0) + (b[i] ?? 0)));
const pmul = (a: Poly, b: Poly): Poly => {
  const o = new Array(a.length + b.length - 1).fill(0);
  a.forEach((x, i) => b.forEach((y, j) => (o[i + j] += x * y)));
  return trim(o);
};
const pscale = (a: Poly, k: number): Poly => trim(a.map((x) => x * k));
const isZero = (a: Poly) => a.every((x) => x === 0);

const radd = (a: Rat, b: Rat): Rat => ({ num: padd(pmul(a.num, b.den), pmul(b.num, a.den)), den: pmul(a.den, b.den) });
const rmul = (a: Rat, b: Rat): Rat => ({ num: pmul(a.num, b.num), den: pmul(a.den, b.den) });
const rinv = (a: Rat): Rat => {
  if (isZero(a.num)) throw new Error("division par zéro");
  return { num: a.den, den: a.num };
};
const rconst = (k: number): Rat => ({ num: [k], den: [1] });

type Tok = { t: "n"; v: number } | { t: "s" } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  const s = src.replace(/\s+/g, "").replace(/·|×/g, "*").replace(/,/g, ".");
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?(meg|mil|[fpnuµmkgt](?![a-z]))?/i.exec(s.slice(i));
    if (m) {
      const v = parseSpice(m[0]);
      if (v === null) throw new Error(`nombre invalide « ${m[0]} »`);
      out.push({ t: "n", v });
      i += m[0].length;
      continue;
    }
    if (/^pi/i.test(s.slice(i))) {
      out.push({ t: "n", v: Math.PI });
      i += 2;
      continue;
    }
    if (c === "s" || c === "S") {
      out.push({ t: "s" });
      i++;
      continue;
    }
    if ("+-*/^()".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    throw new Error(`caractère inattendu « ${c} » (utilise s, nombres, + − * / ^ et parenthèses)`);
  }
  const res: Tok[] = [];
  for (const tk of out) {
    const prev = res[res.length - 1];
    const prevVal = prev && (prev.t === "n" || prev.t === "s" || (prev.t === "op" && prev.v === ")"));
    const curVal = tk.t === "n" || tk.t === "s" || (tk.t === "op" && tk.v === "(");
    if (prevVal && curVal) res.push({ t: "op", v: "*" });
    res.push(tk);
  }
  return res;
}

export function parseRational(src: string): Rat {
  const tk = tokenize(src);
  let p = 0;
  const peek = () => tk[p];
  const isOp = (v: string) => peek()?.t === "op" && (peek() as { v: string }).v === v;
  const expr = (): Rat => {
    let a = term();
    while (isOp("+") || isOp("-")) {
      const op = (tk[p++] as { v: string }).v;
      const b = term();
      a = radd(a, op === "+" ? b : { num: pscale(b.num, -1), den: b.den });
    }
    return a;
  };
  const term = (): Rat => {
    let a = unary();
    while (isOp("*") || isOp("/")) {
      const op = (tk[p++] as { v: string }).v;
      const b = unary();
      a = op === "*" ? rmul(a, b) : rmul(a, rinv(b));
    }
    return a;
  };
  const unary = (): Rat => {
    if (isOp("-")) {
      p++;
      const a = unary();
      return { num: pscale(a.num, -1), den: a.den };
    }
    if (isOp("+")) {
      p++;
      return unary();
    }
    return power();
  };
  const power = (): Rat => {
    const a = atom();
    if (isOp("^")) {
      p++;
      const e = unary();
      if (e.den.length !== 1 || e.num.length !== 1) throw new Error("exposant : entier constant attendu");
      const n = e.num[0] / e.den[0];
      if (!Number.isInteger(n) || Math.abs(n) > 12) throw new Error("exposant entier entre −12 et 12 attendu");
      let r = rconst(1);
      for (let i = 0; i < Math.abs(n); i++) r = rmul(r, a);
      return n < 0 ? rinv(r) : r;
    }
    return a;
  };
  const atom = (): Rat => {
    const t = tk[p++];
    if (!t) throw new Error("expression incomplète");
    if (t.t === "n") return rconst(t.v);
    if (t.t === "s") return { num: [0, 1], den: [1] };
    if (t.v === "(") {
      const a = expr();
      if (!isOp(")")) throw new Error("parenthèse fermante manquante");
      p++;
      return a;
    }
    throw new Error(`« ${t.v} » inattendu`);
  };
  if (!tk.length) throw new Error("H(s) vide");
  const r = expr();
  if (p < tk.length) throw new Error("fin d'expression inattendue");
  const num = trim(r.num);
  const den = trim(r.den);
  if (isZero(den)) throw new Error("dénominateur nul");
  return { num, den };
}

export interface Realized {
  order: number;
  dcGain: number;
  lines: string[];
  poles: [number, number][];
  zeros: [number, number][];
}

export function roots(p: Poly): [number, number][] {
  const q = trim(p);
  const n = q.length - 1;
  if (n < 1) return [];
  const lead = q[n];
  const a = q.map((c) => c / lead);
  let z: [number, number][] = Array.from({ length: n }, (_, k) => {
    const r = Math.pow(Math.abs(a[0]) || 1, 1 / n);
    const th = (2 * Math.PI * k) / n + 0.4;
    return [r * Math.cos(th), r * Math.sin(th)];
  });
  const ev = (x: [number, number]): [number, number] => {
    let re = 1, im = 0;
    for (let k = n - 1; k >= 0; k--) {
      const nr = re * x[0] - im * x[1] + a[k];
      im = re * x[1] + im * x[0];
      re = nr;
    }
    return [re, im];
  };
  for (let it = 0; it < 500; it++) {
    let moved = 0;
    z = z.map((zi, i) => {
      const [fr, fi] = ev(zi);
      let dr = 1, di = 0;
      z.forEach((zj, j) => {
        if (i === j) return;
        const xr = zi[0] - zj[0], xi = zi[1] - zj[1];
        const nr = dr * xr - di * xi;
        di = dr * xi + di * xr;
        dr = nr;
      });
      const m = dr * dr + di * di || 1e-300;
      const qr = (fr * dr + fi * di) / m, qi = (fi * dr - fr * di) / m;
      moved = Math.max(moved, Math.hypot(qr, qi) / (Math.hypot(zi[0], zi[1]) + 1e-300));
      return [zi[0] - qr, zi[1] - qi];
    });
    if (moved < 1e-13) break;
  }
  return z.map(([r, i]) => [r, Math.abs(i) < 1e-9 * (Math.abs(r) + 1e-300) ? 0 : i]);
}

const num = (v: number) => {
  if (v === 0) return "0";
  return Number(v.toPrecision(12)).toString();
};

export function realize(name: string, src: string, inp: string, out: string): Realized {
  const { num: N, den: D } = parseRational(src);
  const n = D.length - 1;
  if (N.length - 1 > n) throw new Error(`impropre : degré du numérateur (${N.length - 1}) > dénominateur (${n}). Ajoute un pôle, ex. Kd*s/(1+s/1meg)`);
  const dcGain = D[0] !== 0 ? N[0] / D[0] : Infinity;
  const poles = roots(D);
  const zeros = roots(N);
  const pre = `_${name.toLowerCase()}`;
  if (n === 0) {
    return { order: 0, dcGain, poles, zeros, lines: [`E${pre}g ${out} 0 ${inp} 0 ${num(N[0] / D[0])}`] };
  }
  let k0 = D.findIndex((c) => c !== 0);
  if (k0 < 0) k0 = 0;
  let w0 = k0 < n ? Math.pow(Math.abs(D[k0] / D[n]), 1 / (n - k0)) : 1;
  if (!(w0 > 0) || !Number.isFinite(w0)) w0 = 1;
  const an = D[n] * Math.pow(w0, n);
  const A = D.map((c, k) => (c * Math.pow(w0, k)) / an);
  const Bf = Array.from({ length: n + 1 }, (_, k) => ((N[k] ?? 0) * Math.pow(w0, k)) / an);
  const d = Bf[n];
  const Bp = Bf.map((b, k) => b - d * A[k]);
  const x = (i: number) => `${pre}_x${i}`;
  const lines: string[] = [];
  for (let i = 1; i <= n; i++) {
    lines.push(`C${pre}_${i} ${x(i)} 0 ${num(1 / w0)}`);
    lines.push(`R${pre}_${i} ${x(i)} 0 1e15`);
    let rhs: string;
    if (i < n) rhs = `V(${x(i + 1)})`;
    else {
      const terms = A.slice(0, n)
        .map((a, k) => (a === 0 ? "" : `-(${num(a)})*V(${x(k + 1)})`))
        .join("");
      rhs = `V(${inp})${terms}`;
    }
    lines.push(`B${pre}_${i} 0 ${x(i)} I=${rhs}`);
  }
  const yTerms = Bp.slice(0, n)
    .map((b, k) => (b === 0 ? "" : `+(${num(b)})*V(${x(k + 1)})`))
    .join("");
  const ff = d !== 0 ? `+(${num(d)})*V(${inp})` : "";
  lines.push(`B${pre}_o ${out} 0 V=0${yTerms}${ff}`);
  return { order: n, dcGain, poles, zeros, lines };
}
