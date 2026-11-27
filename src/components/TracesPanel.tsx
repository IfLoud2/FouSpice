import { useState } from "react";
import { useStore } from "../store";
import { TRACE_COLORS } from "../model";
import { FUNCTIONS, Plan } from "../analysis";
import { fmt } from "../units";

const NONE: never[] = [];

const PRESETS: Record<"tran" | "ac" | "dc" | "noise", [string, string][]> = {
  noise: [
    ["Bruit RMS en sortie", "nrms(ONOISE)"],
    ["Bruit RMS 20 Hz → 20 kHz", "nrms(ONOISE, 20, 20k)"],
    ["Densité de sortie à 1 kHz", "at(ONOISE, 1k)"],
    ["Densité d'entrée à 1 kHz", "at(INOISE, 1k)"],
    ["Bruit RMS ramené en entrée", "nrms(INOISE)"],
  ],
  tran: [
    ["Crête-à-crête", "pp(V(%))"],
    ["Valeur efficace", "rms(V(%))"],
    ["Moyenne", "avg(V(%))"],
    ["Maximum", "max(V(%))"],
    ["Temps de montée", "rise(V(%))"],
    ["Fréquence", "freq(V(%))"],
    ["Valeur finale", "final(V(%))"],
  ],
  ac: [
    ["Bande passante −3 dB", "bw(V(%))"],
    ["Gain à 1 kHz", "at(db(V(%)), 1k)"],
    ["Phase à 1 kHz", "at(ph(V(%)), 1k)"],
    ["Gain max", "max(db(V(%)))"],
    ["Fréquence du max", "xmax(db(V(%)))"],
    ["Marge de phase", "pm(V(%))"],
    ["Marge de gain", "gm(V(%))"],
  ],
  dc: [
    ["Pente max (gain petit signal)", "max(abs(d(V(%))))"],
    ["Seuil à mi-hauteur", "cross(V(%), (max(V(%))+min(V(%)))/2)"],
    ["Valeur à x = 1", "at(V(%), 1)"],
    ["Maximum", "max(V(%))"],
    ["Minimum", "min(V(%))"],
  ],
};

export function TracesPanel({ plan }: { plan: Plan }) {
  const mode = useStore((s) => s.doc.analysis.mode);
  const rows = useStore((s) => s.doc.analysis.rows[mode] ?? NONE);
  const meas = useStore((s) => s.doc.analysis.meas[mode] ?? NONE);
  const probes = useStore((s) => s.doc.probes);
  const parts = useStore((s) => s.doc.parts);
  const sim = useStore((s) => s.sim);
  const st = useStore.getState;
  const snapshot = useStore((s) => s.snapshot);
  const [help, setHelp] = useState(false);

  const live = sim.status === "done" && sim.mode === mode && sim.meta;
  const traceErr = (key: string) => {
    if (!live || !sim.traces) return null;
    const i = sim.traces.findIndex((t) => t.key === key);
    return i >= 0 ? sim.meta!.eval.traces[i] ?? null : null;
  };
  const stepped = live ? sim.meta!.steps : [];
  const stepMeas = (id: string) => {
    if (!live || !sim.meas || stepped.length === 0) return null;
    const i = sim.meas.findIndex((m) => m.id === id);
    if (i < 0) return null;
    return stepped.map((s) => ({ label: s.label, v: s.meas[i]?.value ?? null, err: s.error ?? s.meas[i]?.error ?? null, unit: sim.meas![i].unit }));
  };
  const measOut = (id: string) => {
    if (!live || !sim.meas) return null;
    const i = sim.meas.findIndex((m) => m.id === id);
    return i >= 0 ? { out: sim.meta!.eval.meas[i], unit: sim.meas[i].unit } : null;
  };
  const firstNode = parts.find((p) => p.kind === "NET")?.name ?? "out";

  const probeRows = plan.traces.filter((t) => t.probeId && !t.key.endsWith(":ph"));
  const probeErrs = probes.filter((p) => plan.rowErrors[p.id]);

  return (
    <>
      <section className="panel">
        <h3>
          Courbes
          <span className="actions">
            <button className={`ghost${help ? " on" : ""}`} onClick={() => setHelp((h) => !h)} title="Fonctions disponibles">ƒ(x)</button>
            <button className="ghost" onClick={() => st().addRow(mode, mode === "ac" ? `db(V(${firstNode}))` : mode === "noise" ? "ONOISE" : `V(${firstNode})`)}>+ Courbe</button>
          </span>
        </h3>
        {help && (
          <table className="fnhelp">
            <tbody>
              {FUNCTIONS.map(([f, d]) => (
                <tr key={f}>
                  <td>{f}</td>
                  <td>{d}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="rows">
          {probeRows.map((t) => (
            <div className="trow probe" key={t.key}>
              <span className="swatch" style={{ background: t.color }} />
              <span className="pexpr" title="Sonde placée sur le schéma">
                {mode === "ac" ? `${t.expr.slice(3, -1)}  ·  gain + phase` : t.expr}
              </span>
              <span className="tag">sonde</span>
              <button className="ghost icon xs" title="Retirer la sonde" onClick={() => st().change((d) => ({ ...d, probes: d.probes.filter((p) => p.id !== t.probeId) }))}>✕</button>
            </div>
          ))}
          {probeErrs.map((p) => (
            <div className="trow probe" key={p.id}>
              <span className="swatch" style={{ background: p.color }} />
              <span className="rowerr">{plan.rowErrors[p.id]}</span>
              <button className="ghost icon xs" onClick={() => st().change((d) => ({ ...d, probes: d.probes.filter((q) => q.id !== p.id) }))}>✕</button>
            </div>
          ))}
          {rows.map((r) => {
            const err = plan.rowErrors[r.id] ?? traceErr(r.id);
            return (
              <div key={r.id} className="tblock">
                <div className={`trow${r.on ? "" : " off"}`}>
                  <input type="checkbox" checked={r.on} onChange={(e) => st().updateRow(mode, r.id, { on: e.target.checked })} title="Afficher" />
                  <button
                    className="swatch btn"
                    style={{ background: r.color }}
                    title="Changer la couleur"
                    onClick={() => st().updateRow(mode, r.id, { color: TRACE_COLORS[(TRACE_COLORS.indexOf(r.color) + 1) % TRACE_COLORS.length] })}
                  />
                  <div className={`inp expr${err ? " bad" : ""}`}>
                    <input value={r.expr} spellCheck={false} placeholder="V(out)/V(in)" onFocus={snapshot} onChange={(e) => st().updateRow(mode, r.id, { expr: e.target.value }, false)} />
                  </div>
                  <select className="pane" value={r.plot} title="Panneau de tracé" onChange={(e) => st().updateRow(mode, r.id, { plot: Number(e.target.value) })}>
                    {[1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        P{n}
                      </option>
                    ))}
                  </select>
                  <button className="ghost icon xs" onClick={() => st().removeRow(mode, r.id)}>✕</button>
                </div>
                {err && <div className="rowerr">{err}</div>}
              </div>
            );
          })}
          {probeRows.length === 0 && rows.length === 0 && <p className="muted small">Place une sonde (P) ou ajoute une courbe : V(out), V(out)/V(in), I(R1)*V(out)…</p>}
        </div>
      </section>

      <section className="panel">
        <h3>
          Mesures
          <span className="actions">
            <select
              className="preset"
              value=""
              onChange={(e) => {
                if (e.target.value) st().addMeas(mode, e.target.value.replace("%", firstNode));
              }}
            >
              <option value="">+ Mesure…</option>
              {PRESETS[mode].map(([label, expr]) => (
                <option key={label} value={expr}>
                  {label}
                </option>
              ))}
              <option value=" ">Vide</option>
            </select>
          </span>
        </h3>
        <div className="rows">
          {meas.map((m) => {
            const r = measOut(m.id);
            const err = plan.rowErrors[m.id] ?? r?.out.error ?? null;
            return (
              <div key={m.id} className="tblock">
                <div className="trow">
                  <div className={`inp expr${err ? " bad" : ""}`}>
                    <input value={m.expr} spellCheck={false} placeholder="pp(V(out))" onFocus={snapshot} onChange={(e) => st().updateMeas(mode, m.id, { expr: e.target.value }, false)} />
                  </div>
                  <span className={`mval${r?.out.value != null ? "" : " empty"}`}>
                    {r?.out.value != null ? fmt(r.out.value, r.unit, 4) : "—"}
                  </span>
                  <button className="ghost icon xs" onClick={() => st().removeMeas(mode, m.id)}>✕</button>
                </div>
                {err && <div className="rowerr">{err}</div>}
                {stepMeas(m.id) && (
                  <div className="stepvals">
                    {stepMeas(m.id)!.map((x) => (
                      <span key={x.label} title={x.err ?? ""}>
                        <em>{x.label}</em> {x.v !== null ? fmt(x.v, x.unit, 4) : "—"}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {stepped.length > 0 && <p className="muted small">Balayage : modifie une expression puis relance F9.</p>}
          {meas.length === 0 && <p className="muted small">Ajoute une mesure : temps de montée, bande passante, marge de phase…</p>}
        </div>
      </section>
    </>
  );
}
