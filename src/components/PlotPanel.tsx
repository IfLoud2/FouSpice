import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import { useStore } from "../store";
import { fetchWindow, isFreq, SimMeta } from "../engine";
import { HistPlot, PerfPlot, WcTable } from "./BatchPlot";
import { isMain, sendCmd } from "../sync";
import { togglePanel } from "../workspace";
import { fmt } from "../units";
import type { PlannedTrace } from "../analysis";
import { CursorBar } from "./CursorBar";
import { activeTrace, placeCursor } from "../cursor";
import { useView, PlotView } from "../view";
import { LocusPlot } from "./LocusPlot";
import { FftPlot } from "./FftPlot";
import { exportCsv, exportPng, exportSvg } from "../exporter";

function logSplits(_u: uPlot, _i: number, min: number, max: number): number[] {
  if (!(min > 0) || !(max > min)) return [];
  const out: number[] = [];
  const pick = (mults: number[]) => {
    out.length = 0;
    for (let e = Math.floor(Math.log10(min)); e <= Math.ceil(Math.log10(max)); e++)
      for (const m of mults) {
        const v = m * Math.pow(10, e);
        if (v >= min * (1 - 1e-9) && v <= max * (1 + 1e-9)) out.push(v);
      }
  };
  const decades = Math.log10(max / min);
  pick(decades > 4 ? [1] : decades > 1.2 ? [1, 2, 5] : decades > 0.5 ? [1, 1.5, 2, 3, 5, 7] : [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9]);
  if (out.length < 3) pick([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9]);
  return out;
}

function drawCursors(u: uPlot, cols: number[], select: number[]) {
  const c = useStore.getState().cursor;
  const ctx = u.ctx;
  const { top, height } = u.bbox;
  const act = activeTrace();
  const k = select.indexOf(act);
  const mine = k >= 0 ? cols.indexOf(k) : -1;
  const draw = (x: number | null, vals: (number | null)[] | null, color: string, dash: number[], label: string) => {
    if (x === null) return;
    const px = u.valToPos(x, "x", true);
    if (px < u.bbox.left - 1 || px > u.bbox.left + u.bbox.width + 1) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2 * devicePixelRatio;
    ctx.setLineDash(dash.map((d) => d * devicePixelRatio));
    ctx.beginPath();
    ctx.moveTo(px, top);
    ctx.lineTo(px, top + height);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = color;
    ctx.font = `bold ${11 * devicePixelRatio}px 'Segoe UI', Tahoma, sans-serif`;
    ctx.fillText(label, px + 4 * devicePixelRatio, top + 12 * devicePixelRatio);
    const y = mine >= 0 && vals ? vals[act] : null;
    if (y !== null && y !== undefined && Number.isFinite(y)) {
      const scale = u.series[mine + 1].scale ?? "y";
      const py = u.valToPos(y, scale, true);
      ctx.beginPath();
      ctx.arc(px, py, 4 * devicePixelRatio, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };
  draw(c.a, c.va, "#000000", [], "A");
  draw(c.b, c.vb, "#555555", [5, 4], "B");
}

function showTip(u: uPlot, tip: HTMLDivElement, tr: PlannedTrace[], xUnit: string) {
  const { idx, left, top } = u.cursor;
  if (idx == null || left == null || top == null || left < 0) {
    tip.style.display = "none";
    return;
  }
  const x = u.data[0][idx];
  const rows: { v: number; py: number; t: PlannedTrace }[] = [];
  tr.forEach((t, k) => {
    const v = u.data[k + 1]?.[idx];
    if (v == null || !Number.isFinite(v)) return;
    rows.push({ v, py: u.valToPos(v, u.series[k + 1].scale ?? "y"), t });
  });
  if (!rows.length) {
    tip.style.display = "none";
    return;
  }
  let near = 0;
  rows.forEach((r, i) => {
    if (Math.abs(r.py - top) < Math.abs(rows[near].py - top)) near = i;
  });
  const order = rows.map((r, i) => ({ ...r, i })).sort((a, b) => b.v - a.v);
  const fr = (s: string) => s.replace(/(\d)\.(\d)/g, "$1,$2");
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  tip.innerHTML =
    `<div class="ht-x">${fr(fmt(x, xUnit, 4))}</div>` +
    order
      .map(
        (r) =>
          `<div class="ht-r${r.i === near ? " near" : ""}"><i style="background:${r.t.color}"></i><span>${esc(r.t.label)}</span><b>${fr(fmt(r.v, r.t.unit, 4))}</b></div>`,
      )
      .join("");
  tip.style.display = "block";
  const W = u.over.clientWidth, H = u.over.clientHeight;
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  const ny = rows[near].py;
  let lx = left + 14;
  if (lx + tw > W) lx = left - tw - 14;
  let ly = Math.min(Math.max(ny - th / 2, 0), Math.max(0, H - th));
  if (rows.length === 1) ly = Math.min(Math.max(ny - th - 10, 0), Math.max(0, H - th));
  tip.style.transform = `translate(${Math.max(0, lx)}px, ${ly}px)`;
}

const AXIS = {
  stroke: "#262626",
  grid: { stroke: "rgba(0,0,0,0.10)", width: 1 },
  ticks: { stroke: "#262626", width: 1, size: 5 },
  border: { show: true, stroke: "#262626", width: 1 },
  font: "11px 'Segoe UI', Tahoma, sans-serif",
};

function MultiPlot({ meta, traces, errors, xu }: { meta: SimMeta; traces: PlannedTrace[]; errors: (string | null)[]; xu: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = box.current!;
    host.innerHTML = "";
    const ac = isFreq(meta.kind);
    const xUnit = xu;
    const shown = traces.map((t, i) => ({ t, i })).filter(({ i }) => !errors[i]);
    const paneIds = [...new Set(shown.map((s) => s.t.plot))].sort((a, b) => a - b);
    if (paneIds.length === 0) return;
    const select = shown.map((s) => s.i);
    const panes: { u: uPlot; el: HTMLDivElement; cols: number[] }[] = [];
    let dead = false;
    let timer = 0;
    let seq = 0;
    let last: [number, number] = [meta.x_min, meta.x_max];
    let syncing = false;
    let ready = false;

    const load = async (x0: number, x1: number, reset: boolean) => {
      last = [x0, x1];
      const my = ++seq;
      const w = await fetchWindow(meta.id, x0, x1, Math.min(4096, Math.max(200, host.clientWidth)), select);
      if (dead || my !== seq) return;
      syncing = true;
      for (const p of panes) {
        p.u.setData([w.x, ...p.cols.map((c) => w.ys[c])] as unknown as uPlot.AlignedData, reset);
        if (!reset) p.u.setScale("x", { min: x0, max: x1 });
      }
      syncing = false;
      ready = true;
      if (reset) last = [panes[0].u.scales.x.min ?? x0, panes[0].u.scales.x.max ?? x1];
      useStore.getState().setCursor({ view: [x0, x1] });
    };

    const onScale = (self: uPlot, key: string) => {
      if (key !== "x" || syncing) return;
      const { min, max } = self.scales.x;
      if (min == null || max == null) return;
      const eps = Math.abs(last[1] - last[0]) * 1e-6;
      if (Math.abs(min - last[0]) <= eps && Math.abs(max - last[1]) <= eps) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => load(min, max, false), 50);
    };

    paneIds.forEach((pid, k) => {
      const el = document.createElement("div");
      el.className = "pane-box";
      host.appendChild(el);
      const mine = shown.filter((s) => s.t.plot === pid);
      const units = [...new Set(mine.map((s) => s.t.unit))];
      const yUnit = units.length === 1 ? units[0] : "";
      const logY = meta.kind === "noise" && yUnit.includes("√Hz");
      const lastPane = k === paneIds.length - 1;
      const cols = mine.map((s) => select.indexOf(s.i));
      const tip = document.createElement("div");
      tip.className = "hover-tip";
      const u = new uPlot(
        {
          width: el.clientWidth || host.clientWidth,
          height: Math.max(60, el.clientHeight),
          pxAlign: 0,
          padding: [24, 28, lastPane ? 0 : 4, 0],
          cursor: {
            sync: { key: `fs${meta.id}` },
            drag: { x: true, y: false, setScale: true },
            bind: {
              dblclick: () => () => {
                load(meta.x_min, meta.x_max, true);
                return null;
              },
            },
          },
          legend: { live: true, show: meta.steps.length === 0 },
          scales: { x: ac ? { time: false, distr: 3, range: (_u, a, b) => [a, b] } : { time: false }, ...(logY ? { y: { distr: 3 } } : {}) },
          series: [
            { label: ac ? "f" : meta.kind === "dc" ? "x" : "t", value: (_u, v) => (v == null ? "—" : fmt(v, xUnit, 4)) },
            ...mine.map((s) => ({
              label: s.t.label,
              stroke: s.t.color,
              width: 1.6,
              dash: s.t.dashed ? [6, 3] : undefined,
              value: (_u: uPlot, v: number | null) => (v == null ? "—" : fmt(v, s.t.unit, 4)),
              points: { show: false },
            })),
          ],
          axes: [
            {
              ...AXIS,
              values: (_u, vals) => vals.map((v) => (v == null ? "" : fmt(v, xUnit, 3).replace(/(\.\d*?[1-9])0+(?=\D*$)|\.0+(?=\D*$)/, "$1"))),
              show: lastPane,
              size: lastPane ? 38 : 4,
              ...(ac ? { splits: logSplits, filter: (_u: uPlot, sp: number[]) => sp } : {}),
            },
            { ...AXIS, values: (_u, vals) => vals.map((v) => (v == null ? "" : fmt(v, yUnit, 3))), size: yUnit.length > 3 ? 84 : 66 },
          ],
          hooks: {
            setScale: [onScale],
            draw: [(self) => drawCursors(self, cols, select)],
            setCursor: [(self) => showTip(self, tip, mine.map((m) => m.t), xUnit)],
          },
        },
        [[], ...mine.map(() => [])] as unknown as uPlot.AlignedData,
        el,
      );
      panes.push({ u, el, cols });
      u.over.appendChild(tip);
      u.over.addEventListener("mouseleave", () => (tip.style.display = "none"));
      let downX = 0;
      u.over.addEventListener("mousedown", (e) => {
        downX = e.clientX;
      });
      u.over.addEventListener("mouseup", (e) => {
        if (e.button !== 0 || Math.abs(e.clientX - downX) > 3) return;
        const rect = u.over.getBoundingClientRect();
        const x = u.posToVal(e.clientX - rect.left, "x");
        placeCursor(e.shiftKey ? "b" : "a", x);
      });
    });
    const unsub = useStore.subscribe((s, prev) => {
      if (ready && s.cursor.a === prev.cursor.a && s.cursor.b === prev.cursor.b && s.cursor.va === prev.cursor.va && s.cursor.vb === prev.cursor.vb && s.cursor.trace === prev.cursor.trace) return;
      if (ready) panes.forEach((p) => p.u.redraw(false, true));
    });

    const resize = () => {
      for (const p of panes) p.u.setSize({ width: p.el.clientWidth, height: Math.max(60, p.el.clientHeight) });
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    requestAnimationFrame(resize);
    load(meta.x_min, meta.x_max, true);
    return () => {
      dead = true;
      unsub();
      ro.disconnect();
      window.clearTimeout(timer);
      panes.forEach((p) => p.u.destroy());
      host.innerHTML = "";
    };
  }, [meta, traces, errors, xu]);
  return <div ref={box} className="panes" />;
}

const VIEWS_AC: [PlotView, string, string][] = [
  ["curves", "Bode", "Courbes en fonction de f"],
  ["black", "Black", "Gain (dB) en fonction de la phase"],
  ["nichols", "Nichols", "Black + contours de la boucle fermée"],
  ["nyquist", "Nyquist", "Plan complexe Re/Im"],
];

const VIEWS_TRAN: [PlotView, string, string][] = [
  ["curves", "Temporel", "Courbes en fonction du temps"],
  ["fft", "FFT", "Spectre et distorsion harmonique"],
];

function ExportMenu({ body }: { body: React.RefObject<HTMLDivElement | null> }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const { view } = useView();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const run = async (fn: () => Promise<void>) => {
    setOpen(false);
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const st = () => useStore.getState();
  const title = () => st().doc.meta?.title;
  return (
    <div className="exp" ref={ref}>
      <button
        className="btn-interp"
        disabled={busy}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setPos({ x: r.right, y: r.bottom + 2 });
          setOpen((o) => !o);
        }}
      >
        {busy ? "Export…" : "Exporter ▾"}
      </button>
      {open && (
        <div className="menu" style={{ position: "fixed", right: window.innerWidth - pos.x, top: pos.y }}>
          <button onClick={() => run(() => exportCsv(st().sim, title()))}>Données CSV (pleine résolution)</button>
          <button onClick={() => run(async () => {
            if (body.current) await exportPng(body.current, st().sim, title());
          })}>Image PNG (vue actuelle)</button>
          <button disabled={view !== "curves"} onClick={() => run(() => exportSvg(st().sim, title()))}>
            Image SVG vectorielle{view !== "curves" ? " (vue courbes)" : ""}
          </button>
        </div>
      )}
    </div>
  );
}

export function PlotPanel(_: { docked?: boolean } = {}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const sim = useStore((s) => s.sim);
  useStore((s) => s.cursor.trace);
  const { view, setView, mode } = useView();
  const { status, meta, traces, error, warnings, progress } = sim;
  const ac = meta?.kind === "ac";
  const batch = sim.batch;
  const base0 = ac ? VIEWS_AC : meta?.kind === "tran" ? VIEWS_TRAN : [];
  const extra: [PlotView, string, string][] =
    batch?.kind === "step"
      ? [["perf", "Performance", "Mesures en fonction du paramètre balayé"]]
      : batch?.kind === "mc"
        ? [["hist", "Histogrammes", "Distribution des mesures sur les tirages Monte Carlo"]]
        : batch?.kind === "wc"
          ? [["wc", "Pire cas", "Bornes des mesures aux coins de tolérance"]]
          : [];
  const views = extra.length && meta?.steps.length ? [...(base0.length ? base0 : ([["curves", "Courbes", "Courbes"]] as [PlotView, string, string][])), ...extra] : base0;
  const v: PlotView = views.some(([k]) => k === view) ? view : "curves";
  const special = v === "perf" || v === "hist" || v === "wc";
  const ti = meta ? activeTrace() : -1;
  const tr = ti >= 0 ? traces?.[ti] : undefined;
  const open = (id: "interp" | "journal") => (isMain ? togglePanel(id) : sendCmd(`open:${id}`));
  return (
    <section className="plots">
      <div className="plots-head">
        {meta && status !== "running" && (
          <span className="muted">
            {meta.kind === "tran" ? "Transitoire" : meta.kind === "dc" ? "Balayage DC" : meta.kind === "noise" ? "Bruit" : "AC"} · {meta.points.toLocaleString("fr-BE")} points{meta.steps.length > 0 ? ` · ${meta.steps.length} pas` : ""} · {meta.ms} ms
          </span>
        )}
        {warnings.length > 0 && (
          <button className="warn-chip" title={`${warnings.join("\n")}\n\nClic : ouvrir le journal`} onClick={() => open("journal")}>
            ⚠ {warnings.length}
          </button>
        )}
        <span className="spacer" />
        {meta && status === "done" && v === "curves" && <span className="muted hint">glisser = zoom · double-clic = tout · clic = curseur A · Maj+clic = B</span>}
        {meta && status === "done" && v !== "curves" && v !== "fft" && !special && <span className="muted hint">molette = zoom · glisser = déplacer · double-clic = recadrer</span>}
        {views.length > 0 && (
          <div className="seg" role="tablist">
            {views.map(([k, lbl, tip]) => (
              <button key={k} className={v === k ? "on" : ""} title={tip} onClick={() => setView(k)}>
                {lbl}
              </button>
            ))}
          </div>
        )}
        {meta && status === "done" && <ExportMenu body={bodyRef} />}
        <button className="btn-interp" title="Interpréter les courbes (Ctrl+I)" onClick={() => open("interp")}>
          Interpréter
        </button>
      </div>
      {v === "curves" && <CursorBar />}
      {status === "running" && (
        <div className="progress">
          <div style={{ width: `${Math.max(3, progress)}%` }} />
        </div>
      )}
      <div className="plots-row">
        <div className="plots-body" ref={bodyRef}>
          {status === "error" && <pre className="error">{error}</pre>}
          {status !== "error" && meta && traces && meta.kind !== "op" && traces.length > 0 && v === "curves" && (
            <MultiPlot meta={meta} traces={traces} errors={meta.eval.traces} xu={sim.xUnit ?? (isFreq(meta.kind) ? "Hz" : "s")} />
          )}
          {status !== "error" && meta && tr && v === "fft" && (
            <FftPlot meta={meta} expr={tr.expr} refs={sim.refs ?? {}} color={tr.color} label={tr.label} unit={tr.unit || "V"} />
          )}
          {status !== "error" && meta && batch && sim.meas && v === "perf" && <PerfPlot meta={meta} meas={sim.meas} batch={batch} />}
          {status !== "error" && meta && batch && sim.meas && v === "hist" && <HistPlot meta={meta} meas={sim.meas} batch={batch} />}
          {status !== "error" && meta && batch && sim.meas && v === "wc" && <WcTable meta={meta} meas={sim.meas} batch={batch} />}
          {status !== "error" && meta && tr && v !== "curves" && v !== "fft" && !special && (
            <LocusPlot id={meta.id} expr={tr.expr} refs={sim.refs ?? {}} view={v as "black" | "nichols" | "nyquist"} color={tr.color} label={tr.label} loop={mode === "loop"} />
          )}
          {status === "idle" && !meta && (
            <div className="empty">
              Place des sondes avec <kbd>P</kbd> ou ajoute des courbes, puis lance la simulation avec <kbd>F9</kbd>.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
