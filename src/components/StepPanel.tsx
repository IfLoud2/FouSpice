import { useStore } from "../store";
import { McCfg, StepCfg, defaultMc } from "../model";
import { MAX_RUNS, parseTol, tolerated } from "../montecarlo";
import { PARAM_LABEL, TEMP_PART, paramsFor, stepUnit, stepValues } from "../stepping";
import { eng } from "../units";

export function StepPanel() {
  const doc = useStore((s) => s.doc);
  const cfg = doc.analysis.step;
  const change = useStore((s) => s.change);
  const snapshot = useStore((s) => s.snapshot);
  const set = (patch: Partial<StepCfg>, record = true) =>
    change((d) => ({ ...d, analysis: { ...d.analysis, step: { ...d.analysis.step, ...patch } } }), record);
  const candidates = doc.parts.filter((p) => paramsFor(p.kind).length > 0);
  const temp = cfg.part.toUpperCase() === TEMP_PART;
  const part = doc.parts.find((p) => p.name.toLowerCase() === cfg.part.toLowerCase());
  const params = temp ? (["temp"] as const) : part ? paramsFor(part.kind) : [];
  const { values, error } = stepValues(cfg);
  const unit = stepUnit(doc, cfg);
  const field = (label: string, key: "from" | "to" | "by" | "count" | "list", wide = false) => (
    <label className={`field${wide ? " wide" : ""}`}>
      <span>{label}</span>
      <div className="inp">
        <input value={cfg[key]} spellCheck={false} onFocus={snapshot} onChange={(e) => set({ [key]: e.target.value }, false)} />
      </div>
    </label>
  );

  return (
    <section className="panel">
      <h3>
        Balayage
        <span className="actions">
          <label className="toggle">
            <input type="checkbox" checked={cfg.on} onChange={(e) => set({ on: e.target.checked })} />
            <span className="sw" />
          </label>
        </span>
      </h3>
      {cfg.on && (
        <>
          <div className="row2">
            <label className="field">
              <span>Composant</span>
              <div className="inp">
                <select
                  value={temp ? TEMP_PART : part?.name ?? ""}
                  onChange={(e) => {
                    if (e.target.value === TEMP_PART) {
                      set({ part: TEMP_PART, param: "temp", mode: "list", list: "-40, 0, 27, 85, 125" });
                      return;
                    }
                    const p = doc.parts.find((q) => q.name === e.target.value);
                    set({ part: e.target.value, param: p ? paramsFor(p.kind)[0] : "value" });
                  }}
                >
                  {!part && !temp && <option value="">—</option>}
                  <option value={TEMP_PART}>Température</option>
                  {candidates.map((p) => (
                    <option key={p.id} value={p.name}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </label>
            <label className="field">
              <span>Paramètre</span>
              <div className="inp">
                <select value={cfg.param} onChange={(e) => set({ param: e.target.value as StepCfg["param"] })}>
                  {params.map((p) => (
                    <option key={p} value={p}>
                      {PARAM_LABEL[p]}
                    </option>
                  ))}
                </select>
              </div>
            </label>
          </div>
          <div className="seg small">
            {(["list", "lin", "log"] as const).map((m) => (
              <button key={m} className={cfg.mode === m ? "on" : ""} onClick={() => set({ mode: m })}>
                {m === "list" ? "Liste" : m === "lin" ? "Linéaire" : "Log"}
              </button>
            ))}
          </div>
          {cfg.mode === "list" && <div className="row1">{field("Valeurs", "list", true)}</div>}
          {cfg.mode === "lin" && (
            <div className="row3">
              {field("De", "from")}
              {field("À", "to")}
              {field("Pas", "by")}
            </div>
          )}
          {cfg.mode === "log" && (
            <div className="row3">
              {field("De", "from")}
              {field("À", "to")}
              {field("Nb points", "count")}
            </div>
          )}
          {error ? (
            <p className="rowerr">{error}</p>
          ) : (
            <p className="muted small">
              {values.length} pas : {values.slice(0, 6).map((v) => eng(v, unit, 3)).join(" · ")}
              {values.length > 6 ? " …" : ""}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function McPanel() {
  const doc = useStore((s) => s.doc);
  const cfg = doc.analysis.mc ?? defaultMc();
  const change = useStore((s) => s.change);
  const snapshot = useStore((s) => s.snapshot);
  const set = (patch: Partial<McCfg>, record = true) => change((d) => ({ ...d, analysis: { ...d.analysis, mc: { ...(d.analysis.mc ?? defaultMc()), ...patch } } }), record);
  const tol = tolerated(doc);
  const field = (label: string, key: "runs" | "seed" | "deftol", title?: string) => (
    <label className="field" title={title}>
      <span>{label}</span>
      <div className={`inp${key === "deftol" && cfg.deftol && parseTol(cfg.deftol) === null ? " bad" : ""}`}>
        <input value={cfg[key]} spellCheck={false} placeholder={key === "deftol" ? "ex. 5%" : ""} onFocus={snapshot} onChange={(e) => set({ [key]: e.target.value }, false)} />
      </div>
    </label>
  );
  return (
    <section className="panel">
      <h3>
        Tolérances
        <span className="actions">
          <label className="toggle">
            <input type="checkbox" checked={cfg.on} onChange={(e) => set({ on: e.target.checked })} />
            <span className="sw" />
          </label>
        </span>
      </h3>
      {cfg.on && (
        <>
          <div className="seg small">
            <button className={cfg.kind === "mc" ? "on" : ""} onClick={() => set({ kind: "mc" })}>Monte Carlo</button>
            <button className={cfg.kind === "wc" ? "on" : ""} onClick={() => set({ kind: "wc" })}>Pire cas</button>
          </div>
          {cfg.kind === "mc" ? (
            <div className="row3">
              {field("Tirages", "runs", `2 à ${MAX_RUNS}, le premier est le nominal`)}
              {field("Graine", "seed", "Même graine = mêmes tirages")}
              {field("Tol. défaut", "deftol", "Appliquée aux R/C/L sans tolérance propre")}
            </div>
          ) : (
            <div className="row2">{field("Tol. défaut", "deftol", "Appliquée aux R/C/L sans tolérance propre")}</div>
          )}
          {cfg.kind === "mc" && (
            <div className="seg small">
              <button className={cfg.dist === "gauss" ? "on" : ""} title="Normale, tolérance = 3σ (tronquée)" onClick={() => set({ dist: "gauss" })}>Gauss (tol = 3σ)</button>
              <button className={cfg.dist === "uniform" ? "on" : ""} onClick={() => set({ dist: "uniform" })}>Uniforme</button>
            </div>
          )}
          <p className="muted small">
            {tol.length === 0
              ? "Aucun composant tolérancé : renseigne « Tolérance » dans les propriétés d'une R/C/L, ou une tolérance par défaut."
              : `${tol.length} composant${tol.length > 1 ? "s" : ""} : ${tol.slice(0, 8).map((t) => `${t.part.name} ±${+(t.tol * 100).toPrecision(3)} %`).join(" · ")}${tol.length > 8 ? " …" : ""}`}
          </p>
          {doc.analysis.step.on && <p className="warn">Le balayage de paramètre est ignoré tant que les tolérances sont actives.</p>}
        </>
      )}
    </section>
  );
}
