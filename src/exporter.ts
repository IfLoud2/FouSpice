import { invoke } from "@tauri-apps/api/core";
import { fetchWindow } from "./engine";
import type { SimState } from "./store";
import { fmt } from "./units";

export function download(name: string, data: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(data);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

function baseName(title?: string) {
  const s = (title ?? "fspice").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  return s || "fspice";
}

function okTraces(sim: SimState) {
  const tr = sim.traces ?? [];
  const errs = sim.meta?.eval.traces ?? [];
  return tr.map((t, i) => ({ t, i })).filter(({ i }) => !errs[i]);
}

function xName(sim: SimState) {
  const k = sim.meta?.kind;
  return k === "ac" || k === "noise" ? "freq_Hz" : k === "dc" ? `sweep_${sim.xUnit ?? "V"}` : "time_s";
}

export async function exportCsv(sim: SimState, title?: string) {
  if (!sim.meta) return;
  const ok = okTraces(sim);
  const txt = await invoke<string>("export_csv", {
    id: sim.meta.id,
    select: ok.map(({ i }) => i),
    names: ok.map(({ t }) => (t.unit ? `${t.label} [${t.unit}]` : t.label)),
    xname: xName(sim),
  });
  download(`${baseName(title)}.csv`, new Blob([txt], { type: "text/csv" }));
}

export async function exportPng(host: HTMLElement, sim: SimState, title?: string) {
  const r0 = host.getBoundingClientRect();
  const dpr = devicePixelRatio || 1;
  const legendH = 26;
  const c = document.createElement("canvas");
  c.width = Math.round(r0.width * dpr);
  c.height = Math.round((r0.height + legendH) * dpr);
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.scale(dpr, dpr);
  g.font = "bold 12px 'Segoe UI', Tahoma, sans-serif";
  g.fillStyle = "#222";
  let x = 8;
  g.fillText(title ?? "Fspice", x, 17);
  x += g.measureText(title ?? "Fspice").width + 16;
  g.font = "11px 'Segoe UI', Tahoma, sans-serif";
  for (const { t } of okTraces(sim).slice(0, 12)) {
    g.fillStyle = t.color;
    g.fillRect(x, 10, 14, 3);
    g.fillStyle = "#222";
    g.fillText(t.label, x + 18, 16);
    x += g.measureText(t.label).width + 34;
  }
  for (const cv of host.querySelectorAll("canvas")) {
    const r = cv.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    g.drawImage(cv, r.left - r0.left, r.top - r0.top + legendH, r.width, r.height);
  }
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/png"));
  if (blob) download(`${baseName(title)}.png`, blob);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function ticksLin(a: number, b: number, n = 6) {
  const raw = (b - a) / n;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p;
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

function ticksLog(a: number, b: number) {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(a)); e <= Math.ceil(Math.log10(b)); e++) {
    const v = Math.pow(10, e);
    if (v >= a * 0.999 && v <= b * 1.001) out.push(v);
  }
  return out;
}

export async function exportSvg(sim: SimState, title?: string) {
  const meta = sim.meta;
  if (!meta) return;
  const ok = okTraces(sim);
  if (!ok.length) return;
  const w = await fetchWindow(meta.id, meta.x_min, meta.x_max, 1200, ok.map(({ i }) => i));
  const logx = meta.kind === "ac" || meta.kind === "noise";
  const xu = sim.xUnit ?? (logx ? "Hz" : "s");
  const panes = [...new Set(ok.map(({ t }) => t.plot))].sort((a, b) => a - b);
  const W = 900, PH = 260, L = 78, R = 20, T = 34, B = 40, GAP = 18;
  const H = T + panes.length * PH + (panes.length - 1) * GAP + B;
  const X0 = w.x[0], X1 = w.x[w.x.length - 1];
  const sx = (v: number) => L + (logx ? (Math.log10(v) - Math.log10(X0)) / (Math.log10(X1) - Math.log10(X0)) : (v - X0) / (X1 - X0)) * (W - L - R);
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Arial, sans-serif" font-size="11">`);
  parts.push(`<rect width="100%" height="100%" fill="#fff"/>`);
  parts.push(`<text x="${L}" y="18" font-size="13" font-weight="bold" fill="#222">${esc(title ?? "Fspice")}</text>`);
  const xt = logx ? ticksLog(X0, X1) : ticksLin(X0, X1);
  panes.forEach((pid, pi) => {
    const top = T + pi * (PH + GAP);
    const mine = ok.map((o, k) => ({ ...o, k })).filter((o) => o.t.plot === pid);
    let lo = Infinity, hi = -Infinity;
    for (const { k } of mine) for (const v of w.ys[k]) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (!(hi > lo)) { hi = lo + 1; lo -= 1; }
    const pad = (hi - lo) * 0.05;
    lo -= pad; hi += pad;
    const sy = (v: number) => top + (1 - (v - lo) / (hi - lo)) * PH;
    const units = [...new Set(mine.map((o) => o.t.unit))];
    const yu = units.length === 1 ? units[0] : "";
    parts.push(`<g stroke="#e3e3e3" stroke-width="1">`);
    for (const v of xt) parts.push(`<line x1="${sx(v).toFixed(1)}" y1="${top}" x2="${sx(v).toFixed(1)}" y2="${top + PH}"/>`);
    const yt = ticksLin(lo, hi, 5);
    for (const v of yt) parts.push(`<line x1="${L}" y1="${sy(v).toFixed(1)}" x2="${W - R}" y2="${sy(v).toFixed(1)}"/>`);
    parts.push(`</g>`);
    for (const v of yt) parts.push(`<text x="${L - 6}" y="${(sy(v) + 4).toFixed(1)}" text-anchor="end" fill="#262626">${esc(fmt(v, yu, 3))}</text>`);
    for (const { t, k } of mine) {
      const pts: string[] = [];
      const y = w.ys[k];
      for (let j = 0; j < w.x.length; j++) if (Number.isFinite(y[j])) pts.push(`${sx(w.x[j]).toFixed(1)},${sy(y[j]).toFixed(1)}`);
      parts.push(`<polyline fill="none" stroke="${t.color}" stroke-width="1.5"${t.dashed ? ' stroke-dasharray="6 3"' : ""} points="${pts.join(" ")}"/>`);
    }
    parts.push(`<rect x="${L}" y="${top}" width="${W - L - R}" height="${PH}" fill="none" stroke="#262626"/>`);
    let lx = L + 8;
    for (const { t } of mine) {
      parts.push(`<line x1="${lx}" y1="${top + 12}" x2="${lx + 16}" y2="${top + 12}" stroke="${t.color}" stroke-width="2.5"/>`);
      parts.push(`<text x="${lx + 20}" y="${top + 16}" fill="#222">${esc(t.label)}</text>`);
      lx += 30 + t.label.length * 6.5;
    }
    if (pi === panes.length - 1) for (const v of xt) parts.push(`<text x="${sx(v).toFixed(1)}" y="${top + PH + 16}" text-anchor="middle" fill="#262626">${esc(fmt(v, xu, 3))}</text>`);
  });
  parts.push(`</svg>`);
  download(`${baseName(title)}.svg`, new Blob([parts.join("\n")], { type: "image/svg+xml" }));
}
