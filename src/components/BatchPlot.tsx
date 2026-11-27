import { useEffect, useMemo, useRef, useState } from "react";
import uPlot from "uplot";
import { useStore } from "../store";
import { Batch, Stats, stats, yieldOf } from "../montecarlo";
import { SimMeta } from "../engine";
import { PlannedMeas } from "../analysis";
import { fmt, parseSpice } from "../units";

const AXIS = {
  stroke: "#262626",
  grid: { stroke: "rgba(0,0,0,0.10)", width: 1 },
  ticks: { stroke: "#262626", width: 1, size: 5 },
  border: { show: true, stroke: "#262626", width: 1 },
  font: "11px 'Segoe UI', Tahoma, sans-serif",
};

const COLORS = ["#0050c8", "#c00000", "#008a3e", "#9a5b00", "#7a2fb5", "#007a8a"];
const fr = (s: string) => s.replace(/(\d)\.(\d)/g, "$1,$2");
const f = (v: number | null | undefined, u: string, d = 4) => (v == null || !Number.isFinite(v) ? "—" : fr(fmt(v, u, d)));
const pct = (v: number) => `${v >= 0 ? "+" : ""}${fr(v.toFixed(Math.abs(v) < 10 ? 2 : 1))} %`;

function measValues(meta: SimMeta, i: number): (number | null)[] {
  return meta.steps.map((s) => (s.error ? null : s.meas[i]?.value ?? null));
}

function Chart({ make, deps }: { make: (host: HTMLDivElement) => uPlot | null; deps: unknown[] }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = box.current;
    if (!host) return;
    host.innerHTML = "";
    const u = make(host);
    if (!u) return;
    const ro = new ResizeObserver(() => u.setSize({ width: host.clientWidth, height: Math.max(80, host.clientHeight) }));
    ro.observe(host);
    return () => {
      ro.disconnect();
      u.destroy();
    };
  }, deps);
  return <div className="bplot" ref={box} />;
}

function Empty({ meas }: { meas: PlannedMeas[] }) {
  if (meas.length) return null;
  return (
    <div className="empty">
      Aucune mesure : ajoute-en dans <b>Courbes → Mesures</b> (ex. <code>bw(V(out))</code>, <code>pp(V(out))</code>) puis relance.
    </div>
  );
}

export function PerfPlot({ meta, meas, batch }: { meta: SimMeta; meas: PlannedMeas[]; batch: Batch }) {
  const x = batch.values ?? meta.steps.map((_, k) => k);
  const xu = batch.unit ?? "";
  const log = !!batch.log || (x.length > 2 && x.every((v) => v > 0) && x[x.length - 1] / x[0] > 50);
  if (!meas.length) return <Empty meas={meas} />;
  return (
    <div className="batch">
      <div className="fft-bar">
        <span className="muted">
          Graphe de performance · {meas.length} mesure{meas.length > 1 ? "s" : ""} en fonction de {batch.param ?? "paramètre"} · {x.length} pas · axe {log ? "log" : "linéaire"}
        </span>
      </div>
      <div className="batch-grid">
        {meas.map((m, i) => {
          const y = measValues(meta, i);
          const st = stats(y.filter((v): v is number => v !== null));
          return (
            <div className="bcell" key={m.id}>
              <div className="bcell-head">
                <b style={{ color: COLORS[i % COLORS.length] }}>{m.expr}</b>
                {st && (
                  <span className="muted">
                    {f(st.min, m.unit)} → {f(st.max, m.unit)}
                  </span>
                )}
              </div>
              <Chart
                deps={[meta.id, i, log]}
                make={(host) =>
                  new uPlot(
                    {
                      width: host.clientWidth,
                      height: Math.max(80, host.clientHeight),
                      pxAlign: 0,
                      padding: [10, 18, 0, 0],
                      legend: { show: false },
                      cursor: { drag: { x: true, y: false, setScale: true } },
                      scales: { x: log ? { time: false, distr: 3 } : { time: false } },
                      series: [
                        {},
                        { stroke: COLORS[i % COLORS.length], width: 1.6, spanGaps: true, points: { show: true, size: 6, fill: COLORS[i % COLORS.length] } },
                      ],
                      axes: [
                        { ...AXIS, size: 30, values: (_u, v) => v.map((a) => (a == null ? "" : fr(fmt(a, xu, 3)))) },
                        { ...AXIS, size: 66, values: (_u, v) => v.map((a) => (a == null ? "" : fr(fmt(a, m.unit, 3)))) },
                      ],
                    },
                    [x, y] as unknown as uPlot.AlignedData,
                    host,
                  )
                }
              />
            </div>
          );
        })}
      </div>
      <table className="btable">
        <thead>
          <tr>
            <th>{batch.param ?? "pas"}</th>
            {meas.map((m) => (
              <th key={m.id}>{m.expr}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {meta.steps.map((s, k) => (
            <tr key={k}>
              <td>{batch.values ? f(batch.values[k], xu, 4) : s.label}</td>
              {meas.map((m, i) => (
                <td key={m.id}>{s.error ? "erreur" : f(s.meas[i]?.value, m.unit)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function corr(a: number[], b: number[]): number {
  const n = a.length;
  if (n < 3) return 0;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0;
  let saa = 0;
  let sbb = 0;
  for (let i = 0; i < n; i++) {
    sab += (a[i] - ma) * (b[i] - mb);
    saa += (a[i] - ma) ** 2;
    sbb += (b[i] - mb) ** 2;
  }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}

function Histo({ v, st, unit, color, lo, hi }: { v: number[]; st: Stats; unit: string; color: string; lo: number | null; hi: number | null }) {
  const bins = Math.max(6, Math.min(40, Math.round(Math.sqrt(v.length) * 1.5)));
  const span = st.max - st.min || Math.abs(st.mean) * 1e-6 || 1;
  const w = span / bins;
  const xs = Array.from({ length: bins }, (_, k) => st.min + (k + 0.5) * w);
  const ys = new Array(bins).fill(0);
  for (const a of v) ys[Math.min(bins - 1, Math.floor((a - st.min) / w))]++;
  return (
    <Chart
      deps={[v, unit, lo, hi]}
      make={(host) =>
        new uPlot(
          {
            width: host.clientWidth,
            height: Math.max(80, host.clientHeight),
            pxAlign: 0,
            padding: [10, 18, 0, 0],
            legend: { show: false },
            cursor: { show: false },
            scales: { x: { time: false, range: () => [st.min - w, st.max + w] }, y: { range: (_u, _a, b) => [0, b * 1.1] } },
            series: [{}, { stroke: color, fill: `${color}55`, width: 1, paths: uPlot.paths.bars!({ size: [0.92, Infinity] }), points: { show: false } }],
            axes: [
              { ...AXIS, size: 30, values: (_u, a) => a.map((x) => (x == null ? "" : fr(fmt(x, unit, 3)))) },
              { ...AXIS, size: 40, values: (_u, a) => a.map((x) => (x == null || !Number.isInteger(x) ? "" : String(x))) },
            ],
            hooks: {
              draw: [
                (u) => {
                  const g = u.ctx;
                  const line = (x: number, c: string, dash: number[]) => {
                    const px = u.valToPos(x, "x", true);
                    g.save();
                    g.strokeStyle = c;
                    g.setLineDash(dash.map((d) => d * devicePixelRatio));
                    g.lineWidth = devicePixelRatio;
                    g.beginPath();
                    g.moveTo(px, u.bbox.top);
                    g.lineTo(px, u.bbox.top + u.bbox.height);
                    g.stroke();
                    g.restore();
                  };
                  line(st.mean, "#262626", []);
                  line(st.mean - 3 * st.sd, "#888", [4, 3]);
                  line(st.mean + 3 * st.sd, "#888", [4, 3]);
                  if (lo !== null) line(lo, "#c00000", [2, 2]);
                  if (hi !== null) line(hi, "#c00000", [2, 2]);
                },
              ],
            },
          },
          [xs, ys] as unknown as uPlot.AlignedData,
          host,
        )
      }
    />
  );
}

export function HistPlot({ meta, meas, batch }: { meta: SimMeta; meas: PlannedMeas[]; batch: Batch }) {
  const [lim, setLim] = useState<Record<string, { lo: string; hi: string }>>({});
  const devs = batch.devs ?? [];
  const parts = batch.parts ?? [];
  const rows = useMemo(
    () =>
      meas.map((m, i) => {
        const all = measValues(meta, i);
        const idx = all.map((v, k) => (v === null ? -1 : k)).filter((k) => k >= 0);
        const v = idx.map((k) => all[k]!);
        const st = stats(v);
        const nominal = all[0];
        const cor = parts.map((p, j) => ({ p, r: corr(idx.map((k) => devs[k]?.[j] ?? 0), v) })).sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
        return { m, v, st, nominal, cor };
      }),
    [meta, meas, devs, parts],
  );
  if (!meas.length) return <Empty meas={meas} />;
  const n = meta.steps.length;
  return (
    <div className="batch">
      <div className="fft-bar">
        <span className="muted">
          Monte Carlo · {n} tirages (dont le nominal) · {parts.length} composants tolérancés · traits : moyenne et ±3σ{Object.keys(lim).length ? ", rouge : limites" : ""}
        </span>
      </div>
      <div className="batch-grid">
        {rows.map(({ m, v, st, nominal, cor }, i) => {
          const L = lim[m.id] ?? { lo: "", hi: "" };
          const lo = L.lo.trim() ? parseSpice(L.lo) : null;
          const hi = L.hi.trim() ? parseSpice(L.hi) : null;
          const y = yieldOf(v, lo, hi);
          const set = (p: Partial<typeof L>) => setLim((s) => ({ ...s, [m.id]: { ...L, ...p } }));
          return (
            <div className="bcell hist" key={m.id}>
              <div className="bcell-head">
                <b style={{ color: COLORS[i % COLORS.length] }}>{m.expr}</b>
                <span className="lims">
                  min <input value={L.lo} placeholder="—" onChange={(e) => set({ lo: e.target.value })} /> max <input value={L.hi} placeholder="—" onChange={(e) => set({ hi: e.target.value })} />
                  {y !== null && <b className={y < 0.99 ? "bad" : "ok"}>rendement {fr((y * 100).toFixed(1))} %</b>}
                </span>
              </div>
              <div className="hist-row">
                {st ? <Histo v={v} st={st} unit={m.unit} color={COLORS[i % COLORS.length]} lo={lo} hi={hi} /> : <div className="empty">Aucune valeur</div>}
                {st && (
                  <div className="hist-side">
                    <table className="facts">
                      <tbody>
                        <tr><td>Nominal</td><td>{f(nominal, m.unit)}</td></tr>
                        <tr><td>Moyenne μ</td><td>{f(st.mean, m.unit)}</td></tr>
                        <tr><td>Écart-type σ</td><td>{f(st.sd, m.unit, 3)}</td></tr>
                        {st.mean !== 0 && m.unit !== "dB" && m.unit !== "°" && <tr><td>σ relatif</td><td>{fr(((st.sd / Math.abs(st.mean)) * 100).toFixed(2))} %</td></tr>}
                        <tr><td>Min</td><td>{f(st.min, m.unit)}</td></tr>
                        <tr><td>Max</td><td>{f(st.max, m.unit)}</td></tr>
                        <tr><td>μ − 3σ</td><td>{f(st.mean - 3 * st.sd, m.unit)}</td></tr>
                        <tr><td>μ + 3σ</td><td>{f(st.mean + 3 * st.sd, m.unit)}</td></tr>
                        <tr><td>Valides</td><td>{st.n}/{n}</td></tr>
                      </tbody>
                    </table>
                    {cor.length > 0 && (
                      <>
                        <div className="muted small">Influence (corrélation)</div>
                        <table className="facts">
                          <tbody>
                            {cor.slice(0, 5).map(({ p, r }) => (
                              <tr key={p}>
                                <td>{p}</td>
                                <td>
                                  <span className="cbar" style={{ width: `${Math.abs(r) * 60}px`, background: r >= 0 ? "#0050c8" : "#c00000" }} /> {fr(r.toFixed(2))}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function WcTable({ meta, meas, batch }: { meta: SimMeta; meas: PlannedMeas[]; batch: Batch }) {
  if (!meas.length) return <Empty meas={meas} />;
  const parts = batch.parts ?? [];
  const tols = batch.tols ?? [];
  const val = (run: number, i: number) => {
    const s = meta.steps[run];
    return s && !s.error ? s.meas[i]?.value ?? null : null;
  };
  return (
    <div className="batch">
      <div className="fft-bar">
        <span className="muted">
          Pire cas par sensibilités · {parts.length} composants ({parts.map((p, j) => `${p} ±${+(tols[j] * 100).toPrecision(3)} %`).join(", ")}) · {meta.steps.length - 1} coins simulés
        </span>
      </div>
      <div className="wc-scroll">
        <table className="btable wc">
          <thead>
            <tr>
              <th>Mesure</th>
              <th>Nominal</th>
              <th>Pire bas</th>
              <th>Pire haut</th>
              <th>Écart</th>
              <th>Composants dominants (effet de +tol)</th>
            </tr>
          </thead>
          <tbody>
            {meas.map((m, i) => {
              const nom = batch.nominal?.[i] ?? val(0, i);
              const cmax = batch.corners?.find((c) => c.meas === i && c.dir === "max");
              const cmin = batch.corners?.find((c) => c.meas === i && c.dir === "min");
              const hi = cmax ? val(cmax.run, i) : null;
              const lo = cmin ? val(cmin.run, i) : null;
              const sens = (batch.sens?.[i] ?? []).map((d, j) => ({ p: parts[j], d })).filter((x): x is { p: string; d: number } => x.d !== null && x.d !== 0);
              const tot = sens.reduce((a, x) => a + Math.abs(x.d), 0) || 1;
              sens.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
              return (
                <tr key={m.id}>
                  <td><b>{m.expr}</b></td>
                  <td>{f(nom, m.unit)}</td>
                  <td>{f(lo, m.unit)}</td>
                  <td>{f(hi, m.unit)}</td>
                  <td>{nom === null || lo === null || hi === null ? "—" : m.unit === "dB" || m.unit === "°" || !nom ? `${lo - nom >= 0 ? "+" : ""}${f(lo - nom, m.unit, 3)} / +${f(hi - nom, m.unit, 3)}` : `${pct(((lo - nom) / Math.abs(nom)) * 100)} / ${pct(((hi - nom) / Math.abs(nom)) * 100)}`}</td>
                  <td className="contrib">
                    {sens.slice(0, 4).map((x) => (
                      <span key={x.p} title={`${x.p} à +tol : ${f(x.d, m.unit)}`}>
                        {x.p} {x.d > 0 ? "↑" : "↓"} {Math.round((Math.abs(x.d) / tot) * 100)} %
                      </span>
                    ))}
                    {sens.length === 0 && <span className="muted">insensible</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted small note">
          Méthode : chaque composant est poussé seul à +tol pour obtenir le signe de son effet, puis on simule pour chaque mesure le coin où tous les composants vont dans le sens défavorable. Exact pour un circuit monotone sur la plage de tolérance ; pour un circuit non monotone, croise avec Monte Carlo.
        </p>
      </div>
    </div>
  );
}

export function useBatch() {
  return useStore((s) => s.sim.batch);
}
