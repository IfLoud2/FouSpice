import { useMemo, useRef } from "react";
import { DockviewReact, DockviewReadyEvent, IDockviewHeaderActionsProps, IDockviewPanelProps, themeLight } from "dockview-react";
import "dockview-react/dist/styles/dockview.css";
import { useStore } from "../store";
import { topology } from "../netlist";
import { plan as makePlan } from "../analysis";
import { Schematic } from "./Schematic";
import { PlotPanel } from "./PlotPanel";
import { InterpPanel } from "./InterpPanel";
import { JournalPanel, NetlistPanel } from "./JournalPanel";
import { Inspector } from "./Inspector";
import { AnalysisPanel } from "./AnalysisPanel";
import { McPanel, StepPanel } from "./StepPanel";
import { TracesPanel } from "./TracesPanel";
import { LibraryPanel } from "./LibraryPanel";
import { Edge, PANEL_IDS, PANEL_TITLES, PanelId, defaultLayout, loadCurrent, minimizeGroup, openPanel, restoreGroup, saveCurrent, setApi, useMin } from "../workspace";
import { detach } from "../sync";
import { inTauri } from "../engine";

function SchematicPane() {
  const doc = useStore((s) => s.doc);
  const topo = useMemo(() => topology(doc), [doc.parts, doc.wires]);
  return (
    <div className="canvas dock-fill">
      <Schematic topo={topo} />
    </div>
  );
}

function TracesPane() {
  const doc = useStore((s) => s.doc);
  const topo = useMemo(() => topology(doc), [doc.parts, doc.wires]);
  const plan = useMemo(() => makePlan(doc, topo, doc.analysis.mode), [doc, topo]);
  return (
    <div className="side dockside">
      <TracesPanel plan={plan} />
    </div>
  );
}

export const PANE_RENDER: Record<PanelId, () => JSX.Element> = {
  schematic: () => <SchematicPane />,
  results: () => <PlotPanel docked />,
  interp: () => <InterpPanel full />,
  journal: () => <JournalPanel />,
  netlist: () => <NetlistPanel />,
  props: () => (
    <div className="side dockside">
      <Inspector />
    </div>
  ),
  analysis: () => (
    <div className="side dockside">
      <AnalysisPanel />
      <StepPanel />
      <McPanel />
    </div>
  ),
  traces: () => <TracesPane />,
  library: () => (
    <div className="side dockside">
      <LibraryPanel />
    </div>
  ),
};

const components = Object.fromEntries(PANEL_IDS.map((id) => [id, (_p: IDockviewPanelProps) => PANE_RENDER[id]()])) as Record<string, React.FunctionComponent<IDockviewPanelProps>>;

function HeaderActions(props: IDockviewHeaderActionsProps) {
  const id = props.activePanel?.id as PanelId | undefined;
  if (!id) return null;
  const onlySchematic = props.panels.every((p) => p.id === "schematic");
  return (
    <div className="dv-actions">
      {!onlySchematic && (
        <button title="Réduire sur le bord (clic sur son onglet pour le rouvrir)" onClick={() => minimizeGroup(props.group, document.querySelector(".fs-dock"))}>
          ▁
        </button>
      )}
      {inTauri && id !== "schematic" && (
        <button title="Détacher dans une fenêtre (second écran)" onClick={() => detach(id)}>
          ⧉
        </button>
      )}
    </div>
  );
}

function EdgeBar({ edge }: { edge: Edge }) {
  const all = useMin((s) => s.groups);
  const groups = all.filter((g) => g.edge === edge);
  if (!groups.length) return null;
  return (
    <div className={`edgebar edge-${edge}`}>
      {groups.map((g) => (
        <div key={g.key} className="edge-group">
          {g.ids.map((id) => (
            <button key={id} title={`Rouvrir ${PANEL_TITLES[id]}`} onClick={() => restoreGroup(g.key, id)}>
              <span>{PANEL_TITLES[id]}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

function Watermark() {
  return <div className="empty">Glisse un onglet ici, ou rouvre un panneau via « Disposition ».</div>;
}

const LS_DET = "fouspice.workspace.detached.v1";

export function Workspace() {
  const timer = useRef(0);
  const onReady = (e: DockviewReadyEvent) => {
    setApi(e.api);
    if (!loadCurrent(e.api)) {
      defaultLayout(e.api);
      saveCurrent();
    }
    if (!e.api.getPanel("schematic")) openPanel("schematic");
    try {
      const det = JSON.parse(localStorage.getItem(LS_DET) ?? "[]") as PanelId[];
      for (const id of det) if (!e.api.getPanel(id)) openPanel(id);
      localStorage.removeItem(LS_DET);
    } catch {
      /* ignore */
    }
    window.addEventListener("beforeunload", saveCurrent);
    setTimeout(() => {
      const bad = e.api.groups.length === 0 || e.api.groups.some((g) => g.width < 40 || g.height < 40);
      const r = document.querySelector(".fs-dock")?.getBoundingClientRect();
      if (bad && r && r.width > 300) {
        defaultLayout(e.api);
        saveCurrent();
      }
    }, 400);
    e.api.onDidLayoutChange(() => {
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(saveCurrent, 300);
    });
  };
  return (
    <div className="dockwrap">
      <EdgeBar edge="left" />
      <div className="dockcenter">
        <DockviewReact
          className="fs-dock"
          theme={themeLight}
          components={components}
          onReady={onReady}
          rightHeaderActionsComponent={HeaderActions}
          watermarkComponent={Watermark}
        />
      </div>
      <EdgeBar edge="right" />
      <EdgeBar edge="bottom" />
    </div>
  );
}

export function rememberDetached(id: PanelId, on: boolean) {
  try {
    const cur = new Set(JSON.parse(localStorage.getItem(LS_DET) ?? "[]") as PanelId[]);
    if (on) cur.add(id);
    else cur.delete(id);
    localStorage.setItem(LS_DET, JSON.stringify([...cur]));
  } catch {
    /* ignore */
  }
}
