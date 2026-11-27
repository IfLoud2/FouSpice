import { useEffect, useState } from "react";
import { useStore } from "../store";
import { useView } from "../view";
import { Interp, interpret } from "../engine";
import { activeTrace, placeCursor } from "../cursor";
import { fmt } from "../units";
import { SHEETS } from "../sheets";
import { dragResize, useLayout } from "../layout";

const VIEW_SHEET: Record<string, string> = { black: "black", nichols: "nichols", nyquist: "nyquist", fft: "fft", hist: "mc", wc: "mc" };

function unitFor(u: string) {
  return u === "dB" || u === "°" ? "V" : u || "V";
}

function fmtFact(v: number | null, unit: string) {
  if (v === null) return "—";
  if (Math.abs(v) < 5e-3 && (unit === "dB" || unit === "°")) v = 0;
  if (unit === "%" || unit === "dB/déc") return `${v.toFixed(Math.abs(v) >= 100 ? 0 : 1).replace(".", ",")} ${unit}`;
  if (unit === "" || unit === "V/V") {
    const a = Math.abs(v);
    const t = a !== 0 && (a < 1e-3 || a >= 1e4) ? v.toExponential(2) : v.toPrecision(3);
    return `${t.replace(".", ",")}${unit ? " " + unit : ""}`;
  }
  if (unit === "rad/s" || unit === "mV/déc") return `${v.toPrecision(3).replace(".", ",")} ${unit}`;
  return fmt(v, unit, 3).replace(/(\d)\.(\d)/g, "$1,$2");
}

export function InterpPanel({ full = false }: { full?: boolean }) {
  const sim = useStore((s) => s.sim);
  useStore((s) => s.cursor.trace);
  const { mode, setMode, view, toggleInterp } = useView();
  const { interpW, set: setLayout } = useLayout();
  const [res, setRes] = useState<Interp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const meta = sim.meta;
  const traces = sim.traces ?? [];
  const errs = meta?.eval.traces ?? [];
  const idx = meta ? activeTrace() : -1;
  const tr = idx >= 0 ? traces[idx] : undefined;

  useEffect(() => {
    if (!meta || !tr || sim.status !== "done") {
      setRes(null);
      return;
    }
    let dead = false;
    setBusy(true);
    interpret(meta.id, tr.expr, sim.refs ?? {}, mode, meta.kind === "dc" ? `${unitFor(tr.unit)}|${sim.xUnit ?? "V"}` : unitFor(tr.unit), meta.steps.length > 0 ? idx : undefined)
      .then((r) => {
        if (!dead) {
          setRes(r);
          setErr(null);
        }
      })
      .catch((e) => {
        if (!dead) {
          setRes(null);
          setErr(String(e));
        }
      })
      .finally(() => !dead && setBusy(false));
    return () => {
      dead = true;
    };
  }, [meta?.id, tr?.expr, tr?.key, idx, mode, sim.status, sim.refs, sim.xUnit]);

  const sheets = res ? [...res.sheets] : [];
  const vs = VIEW_SHEET[view];
  if (vs && !sheets.includes(vs)) sheets.unshift(vs);
  const ac = meta?.kind === "ac";

  return (
    <aside className={`interp${full ? " full" : ""}`} style={full ? undefined : { width: interpW }}>
      {!full && <div className="interp-grip" onPointerDown={(e) => dragResize(e, "x", interpW, -1, 220, () => window.innerWidth - 300, (v) => setLayout({ interpW: v }))} />}
      <div className="interp-head" style={full ? { display: "none" } : undefined}>
        <span className="title">Interprétation</span>
        <span className="spacer" />
        {!full && (
          <button className="x" title="Fermer (Ctrl+I)" onClick={() => toggleInterp(false)}>
            ×
          </button>
        )}
      </div>
      <div className="interp-ctl">
        <label>
          Courbe
          <select
            value={idx}
            onChange={(e) => useStore.getState().setCursor({ trace: Number(e.target.value) })}
            disabled={!traces.length}
          >
            {traces.map((t, i) =>
              errs[i] ? null : (
                <option key={t.key} value={i}>
                  {t.label}
                </option>
              ),
            )}
          </select>
        </label>
        {ac && (
          <label>
            Lire comme
            <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              <option value="auto">Auto</option>
              <option value="filter">Filtre / ampli</option>
              <option value="loop">Boucle ouverte</option>
            </select>
          </label>
        )}
      </div>
      <div className="interp-body">
        {!meta && <div className="muted pad">Lance une simulation (F9) pour interpréter les courbes.</div>}
        {err && <pre className="error">{err}</pre>}
        {busy && !res && <div className="muted pad">Analyse…</div>}
        {res && (
          <>
            <h3 className="interp-title">{res.title}</h3>
            {meta && meta.steps.length > 0 && meta.kind === "ac" && <div className="note">Balayage : interprétation du 1er pas ({meta.steps[0]?.label}).</div>}
            {res.lines.length > 0 && (
              <ul className="interp-lines">
                {res.lines.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
            )}
            {res.notes.map((n, i) => (
              <div key={i} className="note">
                {n}
              </div>
            ))}
            <table className="facts">
              <tbody>
                {res.facts.map((f, i) => (
                  <tr
                    key={i}
                    className={f.x !== null && view === "curves" ? "clickable" : ""}
                    title={[f.hint, f.x !== null && view === "curves" ? "Clic : placer le curseur A ici" : ""].filter(Boolean).join("\n")}
                    onClick={() => f.x !== null && view === "curves" && placeCursor("a", f.x)}
                  >
                    <td>
                      {f.label}
                      {f.hint && <span className="hint-dot">?</span>}
                    </td>
                    <td className="num">{fmtFact(f.value, f.unit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sheets.length > 0 && <div className="sheets-title">Comment lire ce graphe</div>}
            {sheets.map((k) => {
              const s = SHEETS[k];
              if (!s) return null;
              return (
                <details key={k} className="sheet" open={k === vs}>
                  <summary>{s.title}</summary>
                  <ul>
                    {s.read.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                  <div className="formulas">
                    {s.formulas.map((f, i) => (
                      <code key={i}>{f}</code>
                    ))}
                  </div>
                  {s.traps?.map((t, i) => (
                    <div key={i} className="trap">
                      ⚠ {t}
                    </div>
                  ))}
                </details>
              );
            })}
          </>
        )}
      </div>
    </aside>
  );
}
