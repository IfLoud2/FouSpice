import { parseSpice } from "./units";

export interface PwlParsed {
  pts: [number, number][];
  error?: string;
  skipped: number;
}

export function parsePwl(text: string): PwlParsed {
  const pts: [number, number][] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("*")) continue;
    const semi = line.includes(";");
    const cells = (semi ? line.split(";").map((c) => c.replace(",", ".")) : line.split(/[,\t ]+/)).map((c) => c.trim()).filter(Boolean);
    if (cells.length < 2) {
      skipped++;
      continue;
    }
    const t = parseSpice(cells[0]);
    const v = parseSpice(cells[1]);
    if (t === null || v === null) {
      skipped++;
      continue;
    }
    pts.push([t, v]);
  }
  if (pts.length < 2) return { pts, skipped, error: "PWL : au moins 2 points (temps valeur) sont nécessaires" };
  for (let i = 1; i < pts.length; i++)
    if (!(pts[i][0] > pts[i - 1][0])) return { pts, skipped, error: `PWL : les temps doivent croître (ligne ${i + 1} : ${pts[i][0]} ≤ ${pts[i - 1][0]})` };
  if (pts[0][0] < 0) return { pts, skipped, error: "PWL : temps négatif" };
  return { pts, skipped };
}

const num = (v: number) => Number(v.toPrecision(9)).toString();

export function pwlSpice(pts: [number, number][], repeat: boolean): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < pts.length; i += 8) chunks.push(pts.slice(i, i + 8).map(([t, v]) => `${num(t)} ${num(v)}`).join(" "));
  const out = [`PWL(${chunks[0] ?? ""}`];
  for (const c of chunks.slice(1)) out.push(`+ ${c}`);
  out[out.length - 1] += `)${repeat ? " r=0" : ""}`;
  return out;
}
