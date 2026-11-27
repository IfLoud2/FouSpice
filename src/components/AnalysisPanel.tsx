import { useStore } from "../store";
import { eng, parseSpice, validValue } from "../units";

function F({ label, value, unit, onChange }: { label: string; value: string; unit: string; onChange: (v: string) => void }) {
  const snapshot = useStore((s) => s.snapshot);
  const p = parseSpice(value);
  return (
    <label className="field">
      <span>{label}</span>
      <div className={`inp${validValue(value) ? "" : " bad"}`}>
        <input value={value} spellCheck={false} onFocus={snapshot} onChange={(e) => onChange(e.target.value)} />
        {p !== null && <em>{eng(p, unit)}</em>}
      </div>
    </label>
  );
}

export function AnalysisPanel() {
  const an = useStore((s) => s.doc.analysis);
  const change = useStore((s) => s.change);
  const dynDC = useStore((s) => s.dynDC);
  const setDynDC = useStore((s) => s.setDynDC);
  const set = (fn: (a: typeof an) => typeof an) => change((d) => ({ ...d, analysis: fn(d.analysis) }), false);

  return (
    <section className="panel">
      <h3>Analyse</h3>
      <div className="seg">
        {(["tran", "ac", "dc", "noise"] as const).map((m) => (
          <button key={m} className={an.mode === m ? "on" : ""} onClick={() => change((d) => ({ ...d, analysis: { ...d.analysis, mode: m } }))}>
            {m === "tran" ? "Transitoire" : m === "ac" ? "AC" : m === "dc" ? "Balayage DC" : "Bruit"}
          </button>
        ))}
      </div>
      {an.mode === "tran" && (
        <div className="row3">
          <F label="Durée" value={an.tran.tstop} unit="s" onChange={(tstop) => set((a) => ({ ...a, tran: { ...a.tran, tstop } }))} />
          <F label="Pas max" value={an.tran.tstep} unit="s" onChange={(tstep) => set((a) => ({ ...a, tran: { ...a.tran, tstep } }))} />
          <F label="Début enreg." value={an.tran.tstart} unit="s" onChange={(tstart) => set((a) => ({ ...a, tran: { ...a.tran, tstart } }))} />
        </div>
      )}
      {(an.mode === "ac" || an.mode === "noise") && (
        <div className="row3">
          <F label="F début" value={an.ac.fstart} unit="Hz" onChange={(fstart) => set((a) => ({ ...a, ac: { ...a.ac, fstart } }))} />
          <F label="F fin" value={an.ac.fstop} unit="Hz" onChange={(fstop) => set((a) => ({ ...a, ac: { ...a.ac, fstop } }))} />
          <F label="Pts/décade" value={an.ac.ppd} unit="" onChange={(ppd) => set((a) => ({ ...a, ac: { ...a.ac, ppd } }))} />
        </div>
      )}
      {an.mode === "dc" && <DcFields />}
      {an.mode === "noise" && <NoiseFields />}
      <div className="row2">
        <F label="Température (°C)" value={an.temp ?? "27"} unit="" onChange={(temp) => set((a) => ({ ...a, temp }))} />
      </div>
      <label className="toggle">
        <input type="checkbox" checked={dynDC} onChange={(e) => setDynDC(e.target.checked)} />
        <span className="sw" />
        <span>
          Dynamic DC <em className="muted">tensions en direct sur le schéma</em>
        </span>
      </label>
    </section>
  );
}

function DcFields() {
  const an = useStore((s) => s.doc.analysis);
  const parts = useStore((s) => s.doc.parts);
  const change = useStore((s) => s.change);
  const set = (p: Partial<typeof an.dc>) => change((d) => ({ ...d, analysis: { ...d.analysis, dc: { ...d.analysis.dc, ...p } } }), false);
  const srcs = parts.filter((p) => p.kind === "V" || p.kind === "I");
  const cur = srcs.find((p) => p.name.toLowerCase() === an.dc.src.toLowerCase());
  const u = cur?.kind === "I" ? "A" : "V";
  return (
    <>
      <label className="field">
        <span>Source balayée</span>
        <select value={cur?.name ?? ""} onChange={(e) => change((d) => ({ ...d, analysis: { ...d.analysis, dc: { ...d.analysis.dc, src: e.target.value } } }))}>
          {!cur && <option value="">— choisir —</option>}
          {srcs.map((p) => (
            <option key={p.id} value={p.name}>
              {p.name} ({p.kind === "I" ? "courant" : "tension"})
            </option>
          ))}
        </select>
      </label>
      <div className="row3">
        <F label="Début" value={an.dc.start} unit={u} onChange={(start) => set({ start })} />
        <F label="Fin" value={an.dc.stop} unit={u} onChange={(stop) => set({ stop })} />
        <F label="Pas" value={an.dc.step} unit={u} onChange={(step) => set({ step })} />
      </div>
    </>
  );
}

function NoiseFields() {
  const an = useStore((s) => s.doc.analysis);
  const parts = useStore((s) => s.doc.parts);
  const change = useStore((s) => s.change);
  const snapshot = useStore((s) => s.snapshot);
  const nc = an.noise ?? { out: "out", ref: "", src: "V1" };
  const set = (p: Partial<typeof nc>, rec = false) => change((d) => ({ ...d, analysis: { ...d.analysis, noise: { ...nc, ...p } } }), rec);
  const srcs = parts.filter((p) => p.kind === "V" || p.kind === "I");
  const nets = [...new Set(parts.filter((p) => p.kind === "NET").map((p) => p.name))];
  const cur = srcs.find((p) => p.name.toLowerCase() === nc.src.toLowerCase());
  return (
    <>
      <div className="row2">
        <label className="field">
          <span>Sortie V(…)</span>
          <div className="inp">
            <input list="fs-nets" value={nc.out} spellCheck={false} onFocus={snapshot} onChange={(e) => set({ out: e.target.value })} />
          </div>
        </label>
        <label className="field">
          <span>Référence (vide = masse)</span>
          <div className="inp">
            <input list="fs-nets" value={nc.ref} spellCheck={false} onFocus={snapshot} onChange={(e) => set({ ref: e.target.value })} />
          </div>
        </label>
      </div>
      <datalist id="fs-nets">
        {nets.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <label className="field">
        <span>Source d'entrée (bruit ramené)</span>
        <select value={cur?.name ?? ""} onChange={(e) => set({ src: e.target.value }, true)}>
          {!cur && <option value="">— choisir —</option>}
          {srcs.map((p) => (
            <option key={p.id} value={p.name}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">Densités ONOISE (sortie) et INOISE (ramenée à l'entrée) en V/√Hz. Mesure nrms(ONOISE) pour le RMS intégré. La source d'entrée doit avoir une amplitude AC.</p>
    </>
  );
}
