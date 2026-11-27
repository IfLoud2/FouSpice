import { useEffect, useRef, useState } from "react";
import uPlot from "uplot";
import { fft, FftWin, SimMeta, Spectrum } from "../engine";
import { useStore } from "../store";
import { useView } from "../view";
import { fmt } from "../units";

type Range = "auto" | "half" | "all" | "view";

const AXIS = {
  stroke: "#262626",
  grid: { stroke: "rgba(0,0,0,0.10)", width: 1 },
  ticks: { stroke: "#262626", width: 1, size: 5 },
  border: { show: true, stroke: "#262626", width: 1 },
  font: "11px 'Segoe UI', Tahoma, sans-serif",
};

const WINS: [FftWin, string][] = [
  ["blackman", "Blackman-Harris"],
  ["hann", "Hann"],
  ["flattop", "Flat-top (amplitudes)"],
  ["rect", "Rectangulaire"],
];

const fr = (s: string) => s.replace(/(\d)\.(\d)/g, "$1,$2");

export function FftPlot({ meta, expr, refs, color, label, unit }: { meta: SimMeta; expr: string; refs: Record<string, string>; color: string; label: string; unit: string }) {
  const { fftWin, fftLog, fftDb, setFft } = useView();
  const view = useStore((s) => s.cursor.view);
  const [range, setRange] = useState<Range>("auto");
  const [sp, setSp] = useState<Spectrum | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const [t0, t1] =
    range === "all"
      ? [meta.x_min, meta.x_max]
      : range === "view" && view
        ? view
        : [meta.x_min + (meta.x_max - meta.x_min) * (range === "half" ? 0.5 : 0.25), meta.x_max];

  useEffect(() => {
    let dead = false;
    fft(meta.id, expr, refs, t0, t1, fftWin)
      .then((s) => {
        if (!dead) {
          setSp(s);
          setErr(null);
        }
      })
      .catch((e) => !dead && setErr(String(e)));
    return () => {
      dead = true;
    };
  }, [meta.id, expr, refs, t0, t1, fftWin]);

  useEffect(() => {
    const host = box.current;
    if (!host || !sp) return;
    host.innerHTML = "";
    const k0 = fftLog ? 1 : 0;
    const f = sp.f.slice(k0);
    const floor = (sp.amp1 ?? Math.max(...sp.amp)) * 1e-7;
    const y = sp.amp.slice(k0).map((a) => (fftDb ? 20 * Math.log10(Math.max(a, floor, 1e-15)) : a));
    const yu = fftDb ? (unit === "A" ? "dBA" : "dBV") : unit;
    const u = new uPlot(
      {
        width: host.clientWidth,
        height: Math.max(80, host.clientHeight),
        pxAlign: 0,
        padding: [18, 24, 0, 0],
        cursor: { drag: { x: true, y: false, setScale: true } },
        legend: { show: false },
        scales: { x: fftLog ? { time: false, distr: 3 } : { time: false } },
        series: [{ label: "f" }, { label, stroke: color, width: 1.3, points: { show: false } }],
        axes: [
          { ...AXIS, values: (_u, v) => v.map((x) => (x == null ? "" : fr(fmt(x, "Hz", 3)))), size: 34 },
          { ...AXIS, values: (_u, v) => v.map((x) => (x == null ? "" : fftDb ? `${Math.round(x)} ${yu}` : fr(fmt(x, unit, 3)))), size: 70 },
        ],
        hooks: {
          draw: [
            (self) => {
              const g = self.ctx;
              g.save();
              g.beginPath();
              g.rect(self.bbox.left, self.bbox.top, self.bbox.width, self.bbox.height);
              g.clip();
              g.font = `bold ${10 * devicePixelRatio}px 'Segoe UI', Tahoma, sans-serif`;
              for (const h of sp.harmonics) {
                if (h.amp <= 0) continue;
                const xv = self.valToPos(h.f, "x", true);
                const yv = self.valToPos(fftDb ? 20 * Math.log10(Math.max(h.amp, 1e-15)) : h.amp, "y", true);
                if (h.h > 1 && h.amp < floor * 10) continue;
                if (xv < self.bbox.left || xv > self.bbox.left + self.bbox.width) continue;
                if (yv < self.bbox.top || yv > self.bbox.top + self.bbox.height) continue;
                g.fillStyle = h.h === 1 ? "#c00000" : "#444";
                g.beginPath();
                g.arc(xv, yv, 3 * devicePixelRatio, 0, 2 * Math.PI);
                g.fill();
                g.fillText(h.h === 1 ? "F" : `H${h.h}`, xv + 4 * devicePixelRatio, yv - 4 * devicePixelRatio);
              }
              g.restore();
            },
          ],
        },
      },
      [f, y] as unknown as uPlot.AlignedData,
      host,
    );
    u.over.addEventListener("dblclick", () => u.setScale("x", { min: f[0], max: f[f.length - 1] }));
    const ro = new ResizeObserver(() => u.setSize({ width: host.clientWidth, height: Math.max(80, host.clientHeight) }));
    ro.observe(host);
    return () => {
      ro.disconnect();
      u.destroy();
    };
  }, [sp, fftLog, fftDb, color, label, unit]);

  const a1 = sp?.amp1 ?? null;
  return (
    <div className="fft">
      <div className="fft-bar">
        <label>
          Plage
          <select value={range} onChange={(e) => setRange(e.target.value as Range)}>
            <option value="auto">Auto (3/4 finaux)</option>
            <option value="half">2e moitié</option>
            <option value="all">Toute la simulation</option>
            <option value="view" disabled={!view}>
              Zoom des courbes
            </option>
          </select>
        </label>
        <label>
          Fenêtre
          <select value={fftWin} onChange={(e) => setFft({ fftWin: e.target.value as FftWin })}>
            {WINS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <div className="seg">
          <button className={fftLog ? "on" : ""} onClick={() => setFft({ fftLog: true })}>f log</button>
          <button className={!fftLog ? "on" : ""} onClick={() => setFft({ fftLog: false })}>f lin</button>
        </div>
        <div className="seg">
          <button className={fftDb ? "on" : ""} onClick={() => setFft({ fftDb: true })}>dB</button>
          <button className={!fftDb ? "on" : ""} onClick={() => setFft({ fftDb: false })}>linéaire</button>
        </div>
        {sp && (
          <span className="muted">
            {fr(fmt(sp.t0, "s", 3))} → {fr(fmt(sp.t1, "s", 3))} · N = {sp.n.toLocaleString("fr-BE")} · Δf = {fr(fmt(sp.df, "Hz", 3))}
          </span>
        )}
      </div>
      <div className="fft-row">
        <div className="fft-plot" ref={box} />
        {sp && (
          <div className="fft-side">
            <table className="facts">
              <tbody>
                <tr>
                  <td>Fondamentale</td>
                  <td className="num">{sp.fund ? fr(fmt(sp.fund, "Hz", 4)) : "—"}</td>
                </tr>
                <tr>
                  <td>Amplitude crête</td>
                  <td className="num">{a1 !== null ? fr(fmt(a1, unit, 3)) : "—"}</td>
                </tr>
                <tr>
                  <td>Valeur efficace</td>
                  <td className="num">{a1 !== null ? fr(fmt(a1 / Math.SQRT2, unit, 3)) : "—"}</td>
                </tr>
                <tr>
                  <td>Composante continue</td>
                  <td className="num">{fr(fmt(sp.dc, unit, 3))}</td>
                </tr>
                <tr className="hl">
                  <td>THD (H2…H20)</td>
                  <td className="num">{sp.thd !== null ? `${sp.thd.toFixed(sp.thd < 1 ? 3 : 2).replace(".", ",")} %` : "—"}</td>
                </tr>
              </tbody>
            </table>
            <div className="muted small fft-note">
              {sp.periods > 0
                ? `Harmoniques mesurées sur ${sp.periods} période${sp.periods > 1 ? "s" : ""} entières (analyse synchrone, sans fuite).`
                : "Moins d'une période : valeurs approximatives (fenêtre)."}
              {sp.fund && sp.df > sp.fund / 8 ? " Spectre grossier : allonge la simulation (≥ 10 périodes) pour l'affiner." : ""}
            </div>
            <table className="harm">
              <thead>
                <tr>
                  <th>H</th>
                  <th>f</th>
                  <th>crête</th>
                  <th>dBc</th>
                </tr>
              </thead>
              <tbody>
                {sp.harmonics.map((h) => (
                  <tr key={h.h}>
                    <td>{h.h === 1 ? "F" : h.h}</td>
                    <td>{fr(fmt(h.f, "Hz", 3))}</td>
                    <td>{fr(fmt(h.amp, unit, 3))}</td>
                    <td>{h.h === 1 ? "0" : h.dbc < -140 ? "< −140" : h.dbc.toFixed(1).replace(".", ",")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {err && <pre className="error">{err}</pre>}
    </div>
  );
}
