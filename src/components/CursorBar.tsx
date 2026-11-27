import { useStore } from "../store";
import { activeTrace, goExtremum, goLevel } from "../cursor";
import { fmt } from "../units";

export function CursorBar() {
  const sim = useStore((s) => s.sim);
  const c = useStore((s) => s.cursor);
  const setCursor = useStore((s) => s.setCursor);
  const meta = sim.meta;
  const traces = sim.traces ?? [];
  if (!meta || sim.status !== "done" || traces.length === 0) return null;
  const xUnit = meta.kind === "ac" || meta.kind === "noise" ? "Hz" : meta.kind === "dc" ? sim.xUnit ?? "V" : "s";
  const i = activeTrace();
  const t = traces[i];
  const unit = t?.unit ?? "";
  const ya = c.va?.[i] ?? null;
  const yb = c.vb?.[i] ?? null;
  const dx = c.a !== null && c.b !== null ? c.b - c.a : null;
  const dy = ya !== null && yb !== null ? yb - ya : null;

  return (
    <div className="cursorbar">
      <select className="pane" value={i} onChange={(e) => setCursor({ trace: Number(e.target.value) })} title="Courbe suivie par les curseurs">
        {traces.map((tr, k) =>
          meta.eval.traces[k] ? null : (
            <option key={tr.key} value={k}>
              {tr.label}
            </option>
          ),
        )}
      </select>
      <span className="cur a">
        <b>A</b> {c.a !== null ? `${fmt(c.a, xUnit, 4)} · ${ya !== null ? fmt(ya, unit, 4) : "—"}` : "clic"}
      </span>
      <span className="cur b">
        <b>B</b> {c.b !== null ? `${fmt(c.b, xUnit, 4)} · ${yb !== null ? fmt(yb, unit, 4) : "—"}` : "Maj+clic"}
      </span>
      {dx !== null && (
        <span className="cur d">
          Δ {fmt(dx, xUnit, 4)}
          {dy !== null && ` · ${fmt(dy, unit, 4)}`}
          {meta.kind === "tran" && dx !== 0 && ` · 1/Δ ${fmt(1 / Math.abs(dx), "Hz", 4)}`}
        </span>
      )}
      <span className="spacer" />
      {c.msg && <span className="rowerr">{c.msg}</span>}
      <div className="lvl">
        <input
          value={c.level}
          spellCheck={false}
          title="Niveau cible (Entrée ou Ctrl+L)"
          onChange={(e) => setCursor({ level: e.target.value, msg: null })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              goLevel(!e.shiftKey);
            }
          }}
        />
        <select value={c.rel} onChange={(e) => setCursor({ rel: e.target.value as "max" | "first" | "abs" })}>
          <option value="max">sous le max</option>
          <option value="first">vs début</option>
          <option value="abs">absolu</option>
        </select>
        <button className="ghost" onClick={() => goLevel(true)} title="Niveau suivant (Ctrl+L, Ctrl+Maj+L = précédent)">
          Aller <kbd>Ctrl L</kbd>
        </button>
      </div>
      <button className="ghost" onClick={() => goExtremum(true)} title="Maximum visible (Ctrl+M)">
        Max
      </button>
      <button className="ghost" onClick={() => goExtremum(false)} title="Minimum visible (Ctrl+Maj+M)">
        Min
      </button>
      <button className="ghost" onClick={() => setCursor({ a: null, b: null, va: null, vb: null, msg: null })} title="Effacer les curseurs">
        ✕
      </button>
    </div>
  );
}
