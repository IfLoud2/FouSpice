import { VersionTag } from "./Updater";
import { ReactNode, useEffect, useRef, useState } from "react";
import { useStore, Tool } from "../store";
import { Kind, KINDS, defaultMc } from "../model";
import { PaletteIcon } from "./Symbols";
import { EXAMPLES } from "../examples";
import { goExtremum, goLevel } from "../cursor";
import { useView } from "../view";
import { PANEL_IDS, PANEL_TITLES, applyLayout, deleteLayout, exportLayouts, importLayouts, isOpen, resetLayout, saveAs, savedLayouts, togglePanel } from "../workspace";

const PART_GROUPS: { label: string; cols: Kind[][] }[] = [
  { label: "Passifs", cols: [["R", "C", "L"]] },
  { label: "Semi-conducteurs", cols: [["D", "Q", "M"], ["OPAMP"]] },
  { label: "Sources", cols: [["V", "I", "GND"]] },
];

const MODEL_GROUPS: { label: string; cols: Kind[][] }[] = [
  { label: "Sources commandées", cols: [["E", "G"], ["F", "H"]] },
  { label: "Comportemental", cols: [["TF", "B"]] },
  { label: "Commutation", cols: [["SW", "COMP"]] },
];

const SHORT: Partial<Record<Kind, string>> = {
  E: "E : tension ← tension",
  G: "G : courant ← tension",
  F: "F : courant ← courant",
  H: "H : tension ← courant",
  B: "Équation B",
  TF: "Bloc H(s)",
  SW: "Interrupteur",
  COMP: "Comparateur",
  R: "Résistance",
  C: "Condensateur",
  L: "Inductance",
  D: "Diode",
  Q: "Bipolaire",
  M: "MOSFET",
  OPAMP: "Ampli-op",
  V: "Source V",
  I: "Source I",
  GND: "Masse",
};

const ICONS: Record<string, ReactNode> = {
  new: <path d="M7 3h10l6 6v16H7z M17 3v6h6" />,
  open: <path d="M3 8h8l2 3h14v13H3z M3 11h24" />,
  save: <path d="M4 4h18l4 4v18H4z M9 4v7h11V4 M8 26v-9h14v9" />,
  examples: <path d="M5 5h9a3 3 0 0 1 3 3v18a3 3 0 0 0-3-3H5z M25 5h-5a3 3 0 0 0-3 3 M25 5v18h-6" />,
  undo: <path d="M9 10H20a6 6 0 0 1 0 12H11 M9 10l5-5 M9 10l5 5" />,
  redo: <path d="M21 10H10a6 6 0 0 0 0 12h9 M21 10l-5-5 M21 10l-5 5" />,
  del: <path d="M7 7l16 16 M23 7L7 23" />,
  rot: <path d="M22 8a9 9 0 1 0 2 9 M22 3v5h-5" />,
  fit: <path d="M4 10V4h6 M20 4h6v6 M26 20v6h-6 M10 26H4v-6" />,
  select: <path d="M8 4l14 10-6 1.5-3.5 6z" />,
  wire: <path d="M4 8h10v14h12 M4 8h0 M26 22h0" />,
  probe: <path d="M5 25l8-8 M12 10a6 6 0 1 0 8.5 8.5 6 6 0 1 0-8.5-8.5" />,
  label: <path d="M3 15h5l4-5h15v10H12l-4-5" />,
  run: <path d="M9 5l16 10-16 10z" />,
  stop: <path d="M8 8h14v14H8z" />,
  tran: <path d="M3 22c3 0 3-14 6-14s3 14 6 14 3-14 6-14 3 14 6 14 M3 26h24" />,
  ac: <path d="M3 8h10c4 0 6 2 8 6s3 10 6 10 M3 26h24 M3 4v22" />,
  dyn: <path d="M5 22h20 M9 22V12 M15 22V6 M21 22v-8" />,
  step: <path d="M4 24c4-1 6-16 22-18 M4 24c5 0 9-12 22-10 M4 24c6 1 12-6 22-2" />,
  noise: <path d="M3 26h24 M3 4v22 M5 8l2 6 2-9 2 12 2-7 2 5 2-3 2 8 2-4 2 6 2-2" />,
  mc: <path d="M3 26h24 M6 26v-4 M10 26v-10 M14 26V8 M18 26V11 M22 26v-8 M26 26v-3" />,
  dcsweep: <path d="M3 26h24 M3 4v22 M5 24c6 0 7-1 9-8s4-10 11-11" />,
  fft: <path d="M3 26h24 M6 26V20 M10 26V6 M14 26v-9 M18 26V12 M22 26v-4 M26 26v-2" />,
  interp: <path d="M5 5h20v15H13l-6 5v-5H5z M10 11h10 M10 15h6" />,
  bode: <path d="M3 4v22h24 M5 9h8c4 0 6 6 12 14" />,
  black: <path d="M3 4v22h24 M21 6c-2 6-8 8-10 12s1 6 4 6 M15 15h0" />,
  nyquist: <path d="M3 15h24 M15 3v24 M24 15c0-7-12-10-15-3s3 9 6 3" />,
};

function Icon({ name, size = 22 }: { name: string; size?: number }) {
  return (
    <svg viewBox="0 0 30 30" width={size} height={size} className="ico">
      {ICONS[name]}
    </svg>
  );
}

function Big({ icon, label, on, onClick, title, disabled, accent }: { icon: string; label: string; on?: boolean; onClick: () => void; title?: string; disabled?: boolean; accent?: boolean }) {
  return (
    <button className={`big${on ? " on" : ""}${accent ? " accent" : ""}`} onClick={onClick} title={title ?? label} disabled={disabled}>
      <Icon name={icon} size={26} />
      <span>{label}</span>
    </button>
  );
}

function Small({ icon, label, onClick, title, disabled, on }: { icon: string; label: string; onClick: () => void; title?: string; disabled?: boolean; on?: boolean }) {
  return (
    <button className={`small${on ? " on" : ""}`} onClick={onClick} title={title ?? label} disabled={disabled}>
      <Icon name={icon} size={15} />
      <span>{label}</span>
    </button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tgroup">
      <div className="tgroup-body">{children}</div>
      <div className="tgroup-label">{label}</div>
    </div>
  );
}

const isTool = (t: Tool, k: string) => t.t === k;

export function Toolbar({ onRun, onOpen, onSave, onNew }: { onRun: () => void; onOpen: () => void; onSave: () => void; onNew: () => void }) {
  const [tab, setTab] = useState<"schema" | "model" | "sim">("schema");
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const hasSel = useStore((s) => s.sel !== null);
  const running = useStore((s) => s.sim.status === "running");
  const mode = useStore((s) => s.doc.analysis.mode);
  const dynDC = useStore((s) => s.dynDC);
  const stepOn = useStore((s) => s.doc.analysis.step.on);
  const mcOn = useStore((s) => s.doc.analysis.mc?.on);
  const st = useStore.getState;

  const partGroup = (g: { label: string; cols: Kind[][] }) => (

              <Group key={g.label} label={g.label.toUpperCase()}>
                {g.cols.map((col, ci) => (
                  <div className="col" key={ci}>
                    {col.map((k) => (
                      <button
                        key={k}
                        className={`spart${tool.t === "place" && tool.kind === k ? " on" : ""}`}
                        onClick={() => setTool({ t: "place", kind: k, rot: 0 })}
                        title={KINDS[k].key ? `${KINDS[k].label} — touche ${KINDS[k].key}` : KINDS[k].label}
                      >
                        <PaletteIcon kind={k} />
                        <span>{SHORT[k]}</span>
                        {KINDS[k].key && <kbd>{KINDS[k].key}</kbd>}
                      </button>
                    ))}
                  </div>
                ))}
              </Group>
            
  );

  return (
    <header className="toolstrip">
      <div className="tabs">
        <span className="appname">
          <span className="logo">∿</span>Fspice
          <VersionTag />
        </span>
        <button className={`tab${tab === "schema" ? " on" : ""}`} onClick={() => setTab("schema")}>
          SCHÉMA
        </button>
        <button className={`tab${tab === "model" ? " on" : ""}`} onClick={() => setTab("model")}>
          MODÉLISATION
        </button>
        <button className={`tab${tab === "sim" ? " on" : ""}`} onClick={() => setTab("sim")}>
          SIMULATION
        </button>
        <span className="spacer" />
        <LayoutMenu />
        <div className="quick">
          <button className="q" onClick={onSave} title="Enregistrer (Ctrl+S)">
            <Icon name="save" size={14} />
          </button>
          <button className="q" onClick={undo} disabled={!canUndo} title="Annuler (Ctrl+Z)">
            <Icon name="undo" size={14} />
          </button>
          <button className="q" onClick={redo} disabled={!canRedo} title="Rétablir (Ctrl+Y)">
            <Icon name="redo" size={14} />
          </button>
          <button className={`q run${running ? " stop" : ""}`} onClick={onRun} title="Exécuter (F9)">
            <Icon name={running ? "stop" : "run"} size={14} />
          </button>
        </div>
      </div>
      <div className="strip">
        {tab === "schema" ? (
          <>
            <Group label="FICHIER">
              <Big icon="new" label="Nouveau" onClick={onNew} />
              <Big icon="open" label="Ouvrir" onClick={onOpen} title="Ouvrir (Ctrl+O)" />
              <Big icon="save" label="Enregistrer" onClick={onSave} title="Enregistrer (Ctrl+S)" />
              <ExamplesMenu />
            </Group>
            <Group label="ÉDITION">
              <div className="col">
                <Small icon="undo" label="Annuler" onClick={undo} disabled={!canUndo} title="Ctrl+Z" />
                <Small icon="redo" label="Rétablir" onClick={redo} disabled={!canRedo} title="Ctrl+Y" />
                <Small icon="fit" label="Tout voir" onClick={() => window.dispatchEvent(new Event("fs:fit"))} title="F" />
              </div>
              <div className="col">
                <Small icon="del" label="Supprimer" onClick={() => st().deleteSel()} disabled={!hasSel} title="Suppr / F5" />
                <Small icon="rot" label="Pivoter" onClick={() => st().rotateSel()} disabled={!hasSel} title="Ctrl+R / Espace" />
              </div>
            </Group>
            <Group label="OUTILS">
              <Big icon="select" label="Sélection" on={isTool(tool, "select")} onClick={() => setTool({ t: "select" })} title="Échap" />
              <Big icon="wire" label="Fil" on={isTool(tool, "wire")} onClick={() => setTool({ t: "wire" })} title="W / F3" />
              <Big icon="label" label="Nom de nœud" on={tool.t === "place" && tool.kind === "NET"} onClick={() => setTool({ t: "place", kind: "NET", rot: 0 })} title="N / F4" />
              <Big icon="probe" label="Sonde" on={isTool(tool, "probe")} onClick={() => setTool({ t: "probe" })} title="P" />
            </Group>
            {PART_GROUPS.map(partGroup)}
          </>
        ) : tab === "model" ? (
          <>
            <Group label="OUTILS">
              <Big icon="select" label="Sélection" on={isTool(tool, "select")} onClick={() => setTool({ t: "select" })} title="Échap" />
              <Big icon="wire" label="Fil" on={isTool(tool, "wire")} onClick={() => setTool({ t: "wire" })} title="W / F3" />
              <Big icon="label" label="Nom de nœud" on={tool.t === "place" && tool.kind === "NET"} onClick={() => setTool({ t: "place", kind: "NET", rot: 0 })} title="N / F4" />
            </Group>
            {MODEL_GROUPS.map(partGroup)}
            {PART_GROUPS.filter((g) => g.label === "Sources").map(partGroup)}
          </>
        ) : (
          <>
            <Group label="ANALYSE">
              <Big icon="tran" label="Transitoire" on={mode === "tran"} onClick={() => st().change((d) => ({ ...d, analysis: { ...d.analysis, mode: "tran" } }))} />
              <Big icon="ac" label="AC" on={mode === "ac"} onClick={() => st().change((d) => ({ ...d, analysis: { ...d.analysis, mode: "ac" } }))} />
              <Big icon="dcsweep" label="Balayage DC" on={mode === "dc"} onClick={() => st().change((d) => ({ ...d, analysis: { ...d.analysis, mode: "dc" } }))} title="Courbe de transfert : on fait varier une source DC" />
              <Big icon="noise" label="Bruit" on={mode === "noise"} onClick={() => st().change((d) => ({ ...d, analysis: { ...d.analysis, mode: "noise" } }))} title="Densité de bruit en sortie et ramenée en entrée (.noise)" />
              <Big icon="dyn" label="Dynamic DC" on={dynDC} onClick={() => st().setDynDC(!dynDC)} />
              <Big
                icon="step"
                label="Paramètre"
                title="Balayage d'un paramètre (famille de courbes, .step)"
                on={stepOn}
                onClick={() => st().change((d) => ({ ...d, analysis: { ...d.analysis, step: { ...d.analysis.step, on: !d.analysis.step.on } } }))}
              />
              <Big
                icon="mc"
                label="Tolérances"
                title="Monte Carlo / pire cas sur les tolérances des R/C/L"
                on={!!mcOn}
                onClick={() => st().change((d) => ({ ...d, analysis: { ...d.analysis, mc: { ...defaultMc(), ...(d.analysis.mc ?? {}), on: !d.analysis.mc?.on } } }))}
              />
            </Group>
            <Group label="EXÉCUTER">
              <Big icon={running ? "stop" : "run"} label={running ? "Arrêter" : "Exécuter"} onClick={onRun} accent title="F9" />
            </Group>
            <ViewGroup />
            <Group label="CURSEURS">
              <div className="col">
                <Small icon="fit" label="Aller au niveau" onClick={() => goLevel(true)} title="Ctrl+L" />
                <Small icon="fit" label="Maximum" onClick={() => goExtremum(true)} title="Ctrl+M" />
                <Small icon="fit" label="Minimum" onClick={() => goExtremum(false)} title="Ctrl+Maj+M" />
              </div>
            </Group>
          </>
        )}
      </div>
    </header>
  );
}

function ViewGroup() {
  const { view, setView } = useView();
  const ac = useStore((s) => s.sim.meta?.kind === "ac");
  const tran = useStore((s) => s.sim.meta?.kind === "tran");
  return (
    <Group label="INTERPRÉTATION">
      <Big icon="interp" label="Interpréter" onClick={() => togglePanel("interp")} title="Explique les courbes (Ctrl+I)" />
      <div className="col">
        <Small icon="bode" label="Bode" on={view === "curves"} onClick={() => setView("curves")} />
        <Small icon="black" label="Black" on={view === "black"} onClick={() => setView("black")} disabled={!ac} title="Analyse AC requise" />
      </div>
      <div className="col">
        <Small icon="black" label="Nichols" on={view === "nichols"} onClick={() => setView("nichols")} disabled={!ac} title="Analyse AC requise" />
        <Small icon="nyquist" label="Nyquist" on={view === "nyquist"} onClick={() => setView("nyquist")} disabled={!ac} title="Analyse AC requise" />
      </div>
      <div className="col">
        <Small icon="fft" label="FFT" on={view === "fft"} onClick={() => setView("fft")} disabled={!tran} title="Spectre d'un résultat transitoire" />
      </div>
    </Group>
  );
}

function ExamplesMenu() {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div className="exmenu" ref={ref}>
      <button
        className={`big${open ? " on" : ""}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setPos({ x: r.left, y: r.bottom + 2 });
          setOpen((o) => !o);
        }}
        title="Circuits d'exemple"
      >
        <Icon name="examples" size={26} />
        <span>Exemples ▾</span>
      </button>
      {open && (
        <div className="exlist" style={{ left: pos.x, top: pos.y }}>
          {EXAMPLES.map((ex) => (
            <button
              key={ex.file}
              className="exitem"
              onClick={() => {
                const st = useStore.getState();
                st.load(JSON.parse(JSON.stringify(ex.doc)));
                st.setSim({ status: "idle", meta: undefined, traces: undefined, meas: undefined, error: undefined, warnings: [] });
                setOpen(false);
                setTimeout(() => window.dispatchEvent(new Event("fs:fit")), 50);
              }}
            >
              <b>{ex.title}</b>
              <span>{ex.description}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function LayoutMenu() {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [name, setName] = useState("");
  const [, bump] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const r = () => bump((x) => x + 1);
    window.addEventListener("fs:layouts", r);
    return () => window.removeEventListener("fs:layouts", r);
  }, []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const saved = Object.keys(savedLayouts()).sort();
  const flash = (m: string) => {
    setMsg(m);
    setTimeout(() => setMsg(null), 1800);
  };
  return (
    <div className="laymenu" ref={ref}>
      <button
        className={`laybtn${open ? " on" : ""}`}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setPos({ x: r.right, y: r.bottom + 2 });
          setOpen((o) => !o);
        }}
        title="Disposition des panneaux"
      >
        Disposition ▾
      </button>
      {open && (
        <div className="menu laylist" style={{ position: "fixed", right: window.innerWidth - pos.x, top: pos.y }}>
          <div className="lay-sec">Panneaux</div>
          {PANEL_IDS.map((id) => (
            <label key={id} className="lay-item">
              <input
                type="checkbox"
                checked={isOpen(id)}
                onChange={() => {
                  togglePanel(id);
                  bump((x) => x + 1);
                }}
              />
              {PANEL_TITLES[id]}
            </label>
          ))}
          <div className="lay-sec">Dispositions enregistrées</div>
          {saved.length === 0 && <div className="lay-empty">Aucune pour l'instant</div>}
          {saved.map((n) => (
            <div key={n} className="lay-saved">
              <button
                onClick={() => {
                  applyLayout(n);
                  setOpen(false);
                }}
              >
                {n}
              </button>
              <button className="x" title="Supprimer" onClick={() => deleteLayout(n)}>
                ×
              </button>
            </div>
          ))}
          <form
            className="lay-save"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              saveAs(name);
              flash(`« ${name.trim()} » enregistrée`);
              setName("");
            }}
          >
            <input placeholder="Nom (ex. Analyse AC)" value={name} onChange={(e) => setName(e.target.value)} />
            <button type="submit" disabled={!name.trim()}>
              Enregistrer
            </button>
          </form>
          {msg && <div className="lay-msg">{msg}</div>}
          <div className="lay-sep" />
          <button
            className="lay-act"
            onClick={() => {
              resetLayout();
              setOpen(false);
            }}
          >
            Disposition par défaut
          </button>
          <button
            className="lay-act"
            onClick={() => {
              const a = document.createElement("a");
              a.href = URL.createObjectURL(new Blob([exportLayouts()], { type: "application/json" }));
              a.download = "fspice-dispositions.json";
              a.click();
            }}
          >
            Exporter les dispositions…
          </button>
          <button className="lay-act" onClick={() => fileRef.current?.click()}>
            Importer des dispositions…
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                importLayouts(await f.text());
                flash("Dispositions importées");
              } catch {
                flash("Fichier invalide");
              }
              e.target.value = "";
            }}
          />
        </div>
      )}
    </div>
  );
}
