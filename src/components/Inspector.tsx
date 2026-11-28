import { parseTol } from "../montecarlo";
import { createContext, useContext, useState } from "react";
import { useStore } from "../store";
import { KINDS, Part, SrcParams } from "../model";
import { availableModels, type LibFile } from "../library";
import { eng, parseSpice, validValue } from "../units";
import { parsePwl } from "../pwl";
import { realize } from "../laplace";

type Updater = (id: string, patch: Partial<Part>, record?: boolean) => void;
export const PatchCtx = createContext<Updater | null>(null);
function useSnap(): () => void {
  const snap = useStore((s) => s.snapshot);
  return useContext(PatchCtx) ? () => {} : snap;
}

function useUpdater(): Updater {
  const store = useStore((s) => s.updatePart);
  return useContext(PatchCtx) ?? store;
}



function Field({
  label,
  value,
  onChange,
  unit,
  hint = true,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  unit?: string;
  hint?: boolean;
}) {
  const snapshot = useSnap();
  const ok = validValue(value);
  const parsed = parseSpice(value);
  return (
    <label className="field">
      <span>{label}</span>
      <div className={`inp${ok ? "" : " bad"}`}>
        <input value={value} spellCheck={false} onFocus={snapshot} onChange={(e) => onChange(e.target.value)} />
        {hint && ok && parsed !== null && unit !== undefined && <em>{eng(parsed, unit)}</em>}
      </div>
    </label>
  );
}

function SourceFields({ part }: { part: Part }) {
  const update = useUpdater();
  const s = part.src!;
  const u = part.kind === "V" ? "V" : "A";
  const set = (patch: Partial<SrcParams>) => update(part.id, { src: { ...s, ...patch } }, false);
  return (
    <>
      <div className="row2">
        <Field label="DC" value={s.dc} unit={u} onChange={(dc) => set({ dc })} />
        <Field label="AC (amplitude)" value={s.ac} unit={u} onChange={(ac) => set({ ac })} />
      </div>
      <div className="seg small">
        {(["none", "sin", "pulse", "pwl"] as const).map((w) => (
          <button
            key={w}
            className={s.wave === w ? "on" : ""}
            onClick={() => update(part.id, { src: { ...s, wave: w, pwl: s.pwl ?? { text: `0 0\n1m ${u === "V" ? "1" : "1m"}\n2m 0`, repeat: false } } })}
          >
            {w === "none" ? "DC seul" : w === "sin" ? "Sinus" : w === "pulse" ? "Impulsion" : "PWL"}
          </button>
        ))}
      </div>
      {s.wave === "sin" && (
        <div className="row3">
          <Field label="Offset" value={s.sin.off} unit={u} onChange={(off) => set({ sin: { ...s.sin, off } })} />
          <Field label="Amplitude" value={s.sin.amp} unit={u} onChange={(amp) => set({ sin: { ...s.sin, amp } })} />
          <Field label="Fréquence" value={s.sin.freq} unit="Hz" onChange={(freq) => set({ sin: { ...s.sin, freq } })} />
        </div>
      )}
      {s.wave === "pwl" && <PwlFields part={part} />}
      {s.wave === "pulse" && (
        <>
          <div className="row2">
            <Field label="Niveau bas" value={s.pulse.v1} unit={u} onChange={(v1) => set({ pulse: { ...s.pulse, v1 } })} />
            <Field label="Niveau haut" value={s.pulse.v2} unit={u} onChange={(v2) => set({ pulse: { ...s.pulse, v2 } })} />
          </div>
          <div className="row3">
            <Field label="Retard" value={s.pulse.td} unit="s" onChange={(td) => set({ pulse: { ...s.pulse, td } })} />
            <Field label="Montée" value={s.pulse.tr} unit="s" onChange={(tr) => set({ pulse: { ...s.pulse, tr } })} />
            <Field label="Descente" value={s.pulse.tf} unit="s" onChange={(tf) => set({ pulse: { ...s.pulse, tf } })} />
          </div>
          <div className="row2">
            <Field label="Largeur" value={s.pulse.pw} unit="s" onChange={(pw) => set({ pulse: { ...s.pulse, pw } })} />
            <Field label="Période" value={s.pulse.per} unit="s" onChange={(per) => set({ pulse: { ...s.pulse, per } })} />
          </div>
        </>
      )}
    </>
  );
}

function PwlFields({ part }: { part: Part }) {
  const update = useUpdater();
  const snapshot = useSnap();
  const s = part.src!;
  const pw = s.pwl ?? { text: "", repeat: false };
  const r = parsePwl(pw.text);
  const u = part.kind === "V" ? "V" : "A";
  const set = (p: Partial<typeof pw>, record = false) => update(part.id, { src: { ...s, pwl: { ...pw, ...p } } }, record);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const txt = await f.text();
    const parsed = parsePwl(txt);
    if (parsed.pts.length < 2) {
      setFileErr(`Aucune paire « temps, valeur » lisible dans ${f.name}`);
      return;
    }
    setFileErr(null);
    set({ text: parsed.pts.map(([t, v]) => `${t} ${v}`).join("\n") }, true);
  };
  const last = r.pts[r.pts.length - 1];
  return (
    <>
      <label className="field">
        <span>Points (temps valeur, un par ligne)</span>
        <textarea
          className={`pwl${r.error ? " bad" : ""}`}
          rows={5}
          spellCheck={false}
          value={pw.text}
          onFocus={snapshot}
          onChange={(e) => set({ text: e.target.value })}
        />
      </label>
      <div className="pwl-info">
        {fileErr ? (
          <span className="rowerr">{fileErr}</span>
        ) : r.error ? (
          <span className="rowerr">{r.error}</span>
        ) : (
          <span className="muted">
            {r.pts.length} points · durée {eng(last[0], "s")}
            {r.skipped ? ` · ${r.skipped} ligne(s) ignorée(s)` : ""}
          </span>
        )}
      </div>
      <div className="pwl-actions">
        <label className="btn-file">
          Importer CSV…
          <input type="file" accept=".csv,.txt,.dat" onChange={(e) => onFile(e.target.files?.[0])} hidden />
        </label>
        <label className="chk">
          <input type="checkbox" checked={pw.repeat} onChange={(e) => set({ repeat: e.target.checked }, true)} /> Répéter
        </label>
        <span className="muted small">valeurs en {u}</span>
      </div>
    </>
  );
}

const NO_LIB: LibFile[] = [];

function ModelField({ part }: { part: Part }) {
  const update = useUpdater();
  const lib = useStore((s) => s.doc.library ?? NO_LIB);
  const models = availableModels(part.kind, lib);
  const cur = models.find((m) => m.name.toLowerCase() === (part.model ?? "").toLowerCase());
  return (
    <>
      <label className="field">
        <span>Modèle</span>
        <div className="inp">
          <select value={cur?.name ?? ""} onChange={(e) => update(part.id, { model: e.target.value })}>
            {!cur && <option value="">{part.model ?? "—"} (introuvable)</option>}
            {models.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name} · {m.type}
                {m.note ? ` · ${m.note}` : ""}
              </option>
            ))}
          </select>
        </div>
      </label>
      {part.kind === "OPAMP" && cur?.name === "IDEAL" && <p className="muted small">Idéal : V+ et V− ne sont pas utilisés, pas de saturation.</p>}
      {part.kind === "OPAMP" && cur && cur.name !== "IDEAL" && <p className="muted small">Alimente V+ et V− (ex. ±15 V) : la sortie sature près des rails.</p>}
    </>
  );
}

export function Inspector() {
  const sel = useStore((s) => s.sel);
  const part = useStore((s) => s.doc.parts.find((p) => p.id === s.sel));
  const isWire = useStore((s) => s.doc.wires.some((w) => w.id === s.sel));
  const isProbe = useStore((s) => s.doc.probes.some((p) => p.id === s.sel));
  const del = useStore((s) => s.deleteSel);
  const rot = useStore((s) => s.rotateSel);

  const multi = useStore((s) => s.multi);
  if (multi.length > 1)
    return (
      <section className="panel">
        <h3>
          {multi.length} éléments sélectionnés
          <span className="actions">
            <button className="ghost icon danger" onClick={del} title="Supprimer (Suppr)">✕</button>
          </span>
        </h3>
        <p className="muted">Glisse un des éléments pour déplacer tout le groupe. Suppr pour effacer, Échap pour désélectionner.</p>
      </section>
    );
  if (!sel || (!part && !isWire && !isProbe)) {
    return (
      <section className="panel">
        <h3>Propriétés</h3>
        <p className="muted">Sélectionne un composant pour l'éditer.</p>
        <ul className="keys">
          <li><kbd>R</kbd><kbd>C</kbd><kbd>L</kbd><kbd>D</kbd><kbd>Q</kbd><kbd>M</kbd><kbd>U</kbd><kbd>V</kbd><kbd>I</kbd><kbd>G</kbd> placer · <kbd>N</kbd> nommer un nœud</li>
          <li><kbd>W</kbd> fil · <kbd>P</kbd> sonde · <kbd>Espace</kbd> tourner</li>
          <li><kbd>Suppr</kbd> effacer · <kbd>Ctrl</kbd>+<kbd>Z</kbd> annuler</li>
          <li><kbd>F9</kbd> simuler · <kbd>F</kbd> tout voir</li>
        </ul>
      </section>
    );
  }
  if (!part) {
    return (
      <section className="panel">
        <h3>{isWire ? "Fil" : "Sonde"}</h3>
        <button className="danger" onClick={del}>Supprimer</button>
      </section>
    );
  }
  const def = KINDS[part.kind];
  return (
    <section className="panel">
      <h3>
        {def.label}
        <span className="actions">
          {part.lbl && (
            <button className="ghost icon" onClick={() => useStore.getState().updatePart(part.id, { lbl: undefined })} title="Remettre le texte à sa place">
              ⌖
            </button>
          )}
          <button className="ghost icon" onClick={rot} title="Tourner (Espace)">⟳</button>
          <button className="ghost icon danger" onClick={del} title="Supprimer (Suppr)">✕</button>
        </span>
      </h3>
      <PartFields part={part} />
    </section>
  );
}

export function PartFields({ part }: { part: Part }) {
  const update = useUpdater();
  const snapshot = useSnap();
  const def = KINDS[part.kind];
  return (
    <>
      {part.kind !== "GND" && (
        <label className="field">
          <span>{part.kind === "NET" ? "Nom du nœud (utilisable dans V(…))" : "Nom"}</span>
          <div className="inp">
            <input value={part.name} spellCheck={false} onFocus={snapshot} onChange={(e) => update(part.id, { name: e.target.value }, false)} />
          </div>
        </label>
      )}
      {(part.kind === "R" || part.kind === "C" || part.kind === "L") && (
        <div className="row2">
          <Field label="Valeur" value={part.value} unit={def.unit} onChange={(value) => update(part.id, { value }, false)} />
          <label className="field" title="Monte Carlo / pire cas : 1%, 5%, 0.1… (vide = tolérance par défaut)">
            <span>Tolérance</span>
            <div className={`inp${!part.tol || parseTol(part.tol) !== null ? "" : " bad"}`}>
              <input value={part.tol ?? ""} placeholder="—" spellCheck={false} onFocus={snapshot} onChange={(e) => update(part.id, { tol: e.target.value || undefined }, false)} />
              {parseTol(part.tol) !== null && <em>±{+(parseTol(part.tol)! * 100).toPrecision(3)} %</em>}
            </div>
          </label>
        </div>
      )}
      {(part.kind === "D" || part.kind === "Q" || part.kind === "M" || part.kind === "OPAMP") && <ModelField part={part} />}
      {(part.kind === "V" || part.kind === "I") && <SourceFields part={part} />}
      <BehavFields part={part} />
      {(part.kind === "R" || part.kind === "C" || part.kind === "L") && /^\s*[\d.]+\s*M\s*$/.test(part.value) && (
        <p className="warn">« M » = milli en SPICE. Pour méga, écris « meg ».</p>
      )}
    </>
  );
}

const GAIN_LABEL: Partial<Record<string, [string, string, string]>> = {
  E: ["Gain en tension", "V/V", "Vsortie = gain × (V(c+) − V(c−))"],
  G: ["Transconductance", "S", "Isortie = gm × (V(c+) − V(c−)), injecté dans sortie −"],
  F: ["Gain en courant", "A/A", "Isortie = gain × courant traversant les broches de mesure (+ → −)"],
  H: ["Transrésistance", "Ω", "Vsortie = r × courant traversant les broches de mesure (+ → −)"],
};

function BehavFields({ part }: { part: Part }) {
  const update = useUpdater();
  const snapshot = useSnap();
  const pr = part.params ?? {};
  const setP = (k: string, v: string) => update(part.id, { params: { ...pr, [k]: v } }, false);
  const g = GAIN_LABEL[part.kind];
  if (g)
    return (
      <>
        <Field label={g[0]} value={part.value} unit={g[1]} onChange={(value) => update(part.id, { value }, false)} />
        <p className="muted small">{g[2]}. Broches de commande à gauche.</p>
      </>
    );
  if (part.kind === "B") {
    const ok = /^\s*[VI]\s*=\s*\S/i.test(part.value);
    return (
      <>
        <label className="field">
          <span>Expression (V=… ou I=…)</span>
          <textarea className={`pwl${ok ? "" : " bad"}`} rows={2} spellCheck={false} value={part.value} onFocus={snapshot} onChange={(e) => update(part.id, { value: e.target.value }, false)} />
        </label>
        <p className="muted small">
          Ex. <code>V=V(in)*V(ref)</code>, <code>V=limit(10*V(in), -5, 5)</code>, <code>I=1m*tanh(V(a)-V(b))</code>, <code>V=V(x)*(time&gt;1m)</code>. Les nœuds sont ceux du schéma.
        </p>
      </>
    );
  }
  if (part.kind === "TF") return <TfFields part={part} />;
  if (part.kind === "SW")
    return (
      <>
        <div className="row2">
          <Field label="Seuil Vt" value={pr.vt ?? ""} unit="V" onChange={(v) => setP("vt", v)} />
          <Field label="Hystérésis ±Vh" value={pr.vh ?? ""} unit="V" onChange={(v) => setP("vh", v)} />
        </div>
        <div className="row2">
          <Field label="R fermé" value={pr.ron ?? ""} unit="Ω" onChange={(v) => setP("ron", v)} />
          <Field label="R ouvert" value={pr.roff ?? ""} unit="Ω" onChange={(v) => setP("roff", v)} />
        </div>
        <p className="muted small">Fermé quand V(c+) − V(c−) &gt; Vt + Vh, ouvert sous Vt − Vh.</p>
      </>
    );
  if (part.kind === "COMP")
    return (
      <>
        <div className="row3">
          <Field label="Niveau haut" value={pr.vhi ?? ""} unit="V" onChange={(v) => setP("vhi", v)} />
          <Field label="Niveau bas" value={pr.vlo ?? ""} unit="V" onChange={(v) => setP("vlo", v)} />
          <Field label="Hystérésis" value={pr.hyst ?? ""} unit="V" onChange={(v) => setP("hyst", v)} />
        </div>
        <p className="muted small">Sortie haute si V(+) &gt; V(−). Avec hystérésis h : bascule à ±h/2 (trigger de Schmitt).</p>
      </>
    );
  return null;
}

function TfFields({ part }: { part: Part }) {
  const update = useUpdater();
  let info: { order: number; dc: number; poles: [number, number][]; zeros: [number, number][] } | null = null;
  let err: string | null = null;
  try {
    const r = realize(part.name, part.value, "a", "b");
    info = { order: r.order, dc: r.dcGain, poles: r.poles, zeros: r.zeros };
  } catch (e) {
    err = e instanceof Error ? e.message : String(e);
  }
  const fz = ([re, im]: [number, number]) => {
    const f = Math.hypot(re, im) / (2 * Math.PI);
    if (f < 1e-9) return "0 (intégrateur)";
    const tag = re > 1e-12 ? " ⚠ instable" : "";
    return im === 0 ? `${re <= 0 ? "−" : "+"}${eng(f, "Hz")}${tag}` : `${eng(f, "Hz")} (ζ=${(-re / Math.hypot(re, im)).toFixed(2).replace(".", ",")})${tag}`;
  };
  const uniq = (l: [number, number][]) => l.filter(([, im]) => im >= 0);
  return (
    <>
      <label className="field">
        <span>H(s), s en rad/s</span>
        <div className={`inp${err ? " bad" : ""}`}>
          <input value={part.value} spellCheck={false} onChange={(e) => update(part.id, { value: e.target.value }, false)} />
        </div>
      </label>
      {err ? (
        <p className="rowerr">{err}</p>
      ) : (
        info && (
          <div className="tf-info">
            <div>
              Ordre {info.order} · gain statique {Number.isFinite(info.dc) ? `${eng(info.dc, "")} (${(20 * Math.log10(Math.abs(info.dc) || 1e-300)).toFixed(1).replace(".", ",")} dB)` : "∞ (intégrateur)"}
            </div>
            {info.poles.length > 0 && <div>Pôles : {uniq(info.poles).map(fz).join(" · ")}</div>}
            {info.zeros.length > 0 && <div>Zéros : {uniq(info.zeros).map(fz).join(" · ")}</div>}
          </div>
        )
      )}
      <p className="muted small">
        Ex. <code>1/(1+s/6283)</code> (fc 1 kHz), <code>w0^2/(s^2+w0/Q*s+w0^2)</code> avec des nombres, PID <code>Kp+Ki/s+Kd*s/(1+s/1e5)</code>. Entrée haute impédance, sortie idéale référencée à la masse.
      </p>
    </>
  );
}
