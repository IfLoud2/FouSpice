const SUFFIX: [RegExp, number][] = [
  [/^meg/i, 1e6],
  [/^mil/i, 25.4e-6],
  [/^t/i, 1e12],
  [/^g/i, 1e9],
  [/^k/i, 1e3],
  [/^m/i, 1e-3],
  [/^u|^µ/i, 1e-6],
  [/^n/i, 1e-9],
  [/^p/i, 1e-12],
  [/^f/i, 1e-15],
];

export function parseSpice(s: string): number | null {
  const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(.*)$/i.exec(s);
  if (!m) return null;
  let v = parseFloat(m[1]);
  const rest = m[2].trim();
  for (const [re, mul] of SUFFIX) {
    if (re.test(rest)) {
      v *= mul;
      break;
    }
  }
  return Number.isFinite(v) ? v : null;
}

export function validValue(s: string): boolean {
  return /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?[a-zµ]*$/i.test(s.trim());
}

const PREFIXES: [number, string][] = [
  [1e12, "T"],
  [1e9, "G"],
  [1e6, "M"],
  [1e3, "k"],
  [1, ""],
  [1e-3, "m"],
  [1e-6, "µ"],
  [1e-9, "n"],
  [1e-12, "p"],
  [1e-15, "f"],
];

export function eng(v: number, unit = "", digits = 3): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v === 0) return `0 ${unit}`.trim();
  const a = Math.abs(v);
  for (const [mul, p] of PREFIXES) {
    if (a >= mul * 0.9995) {
      const n = v / mul;
      const s = Math.abs(n) >= 100 ? n.toFixed(Math.max(0, digits - 3)) : Math.abs(n) >= 10 ? n.toFixed(Math.max(0, digits - 2)) : n.toFixed(Math.max(0, digits - 1));
      return `${s} ${p}${unit}`.trim();
    }
  }
  return `${v.toExponential(2)} ${unit}`.trim();
}

export function fmt(v: number, unit: string, digits = 3): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (unit === "dB" || unit === "°") return `${Number.isInteger(v) ? v.toFixed(0) : v.toFixed(Math.abs(v) >= 100 ? 1 : 2)} ${unit}`;
  return eng(v, unit, digits);
}
