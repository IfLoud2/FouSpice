import type { DockviewApi, DockviewGroupPanel, SerializedDockview } from "dockview-react";
import { create } from "zustand";

export type PanelId = "schematic" | "results" | "interp" | "journal" | "netlist" | "props" | "analysis" | "traces" | "library";

export const PANEL_TITLES: Record<PanelId, string> = {
  schematic: "Schéma",
  results: "Résultats",
  interp: "Interprétation",
  journal: "Journal",
  netlist: "Netlist",
  props: "Propriétés",
  analysis: "Analyse",
  traces: "Courbes et mesures",
  library: "Modèles",
};

export const PANEL_IDS = Object.keys(PANEL_TITLES) as PanelId[];

const CUR = "fouspice.workspace.current.v1";
const SAVED = "fouspice.workspace.saved.v1";

let api: DockviewApi | null = null;
export const setApi = (a: DockviewApi | null) => (api = a);
export const getApi = () => api;

export function defaultLayout(a: DockviewApi) {
  a.clear();
  const add = (id: PanelId, position?: Parameters<DockviewApi["addPanel"]>[0]["position"], extra: object = {}) =>
    a.addPanel({ id, component: id, title: PANEL_TITLES[id], ...(position ? { position } : {}), ...extra } as Parameters<DockviewApi["addPanel"]>[0]);
  add("schematic");
  add("results", { direction: "below" }, { initialHeight: Math.round(window.innerHeight * 0.36) });
  add("journal", { referencePanel: "results", direction: "within" }, { inactive: true });
  add("netlist", { referencePanel: "results", direction: "within" }, { inactive: true });
  add("props", { referencePanel: "schematic", direction: "right" }, { initialWidth: 340 });
  add("analysis", { referencePanel: "props", direction: "below" });
  add("traces", { referencePanel: "analysis", direction: "within" }, { inactive: true });
  add("library", { referencePanel: "analysis", direction: "within" }, { inactive: true });
  a.getPanel("results")?.api.setActive();
  a.getPanel("analysis")?.api.setActive();
  a.getPanel("schematic")?.api.setActive();
}

function hostOk() {
  const r = document.querySelector(".fs-dock")?.getBoundingClientRect();
  return !!r && r.width > 300 && r.height > 200;
}

export function saveCurrent() {
  if (!api || !hostOk()) return;
  try {
    localStorage.setItem(CUR, JSON.stringify({ v: 2, dock: api.toJSON(), min: useMin.getState().groups }));
  } catch {
    /* ignore */
  }
}

export function loadCurrent(a: DockviewApi): boolean {
  try {
    const s = localStorage.getItem(CUR);
    if (!s) return false;
    const d = JSON.parse(s);
    const dock = (d.v === 2 ? d.dock : d) as SerializedDockview & { grid?: { width?: number; height?: number } };
    if ((dock.grid?.width ?? 1000) < 300 || (dock.grid?.height ?? 1000) < 200) return false;
    a.fromJSON(dock);
    if (d.v === 2) useMin.getState().set(d.min ?? []);
    return a.panels.length > 0;
  } catch {
    return false;
  }
}

export function savedLayouts(): Record<string, SerializedDockview | { v: 2; dock: SerializedDockview; min: MinGroup[] }> {
  try {
    return JSON.parse(localStorage.getItem(SAVED) ?? "{}");
  } catch {
    return {};
  }
}

export function saveAs(name: string) {
  if (!api || !name.trim()) return;
  const all = savedLayouts() as Record<string, unknown>;
  all[name.trim()] = { v: 2, dock: api.toJSON(), min: useMin.getState().groups };
  localStorage.setItem(SAVED, JSON.stringify(all));
  window.dispatchEvent(new Event("fs:layouts"));
}

export function deleteLayout(name: string) {
  const all = savedLayouts();
  delete all[name];
  localStorage.setItem(SAVED, JSON.stringify(all));
  window.dispatchEvent(new Event("fs:layouts"));
}

export function applyLayout(name: string) {
  const l = savedLayouts()[name] as { v?: number; dock?: SerializedDockview; min?: MinGroup[] };
  if (!api || !l) return;
  try {
    api.fromJSON((l.v === 2 ? l.dock : l) as SerializedDockview);
    useMin.getState().set(l.v === 2 ? l.min ?? [] : []);
  } catch {
    defaultLayout(api);
  }
  saveCurrent();
}

export function resetLayout() {
  if (!api) return;
  useMin.getState().set([]);
  defaultLayout(api);
  saveCurrent();
}

export function exportLayouts(): string {
  return JSON.stringify({ current: { v: 2, dock: api?.toJSON(), min: useMin.getState().groups }, saved: savedLayouts() }, null, 2);
}

export function importLayouts(txt: string) {
  const d = JSON.parse(txt);
  if (d.saved) localStorage.setItem(SAVED, JSON.stringify({ ...savedLayouts(), ...d.saved }));
  if (d.current && api) {
    api.fromJSON(d.current.v === 2 ? d.current.dock : d.current);
    useMin.getState().set(d.current.v === 2 ? d.current.min ?? [] : []);
  }
  saveCurrent();
  window.dispatchEvent(new Event("fs:layouts"));
}

export function isOpen(id: PanelId) {
  return !!api?.getPanel(id) || !!isMinimized(id);
}

export function openPanel(id: PanelId) {
  if (!api) return;
  const mg = isMinimized(id);
  if (mg) {
    restoreGroup(mg.key, id);
    return;
  }
  const p = api.getPanel(id);
  if (p) {
    p.api.setActive();
    return;
  }
  const ref = id === "interp" ? "results" : ["journal", "netlist"].includes(id) ? "results" : ["props", "analysis", "traces", "library"].includes(id) ? "analysis" : "schematic";
  const r = api.getPanel(ref) ?? api.panels[0];
  const direction = id === "interp" ? "right" : r ? "within" : undefined;
  api.addPanel({
    id,
    component: id,
    title: PANEL_TITLES[id],
    ...(r ? { position: { referencePanel: r.id, direction } } : {}),
    ...(id === "interp" ? { initialWidth: 340 } : {}),
  } as Parameters<DockviewApi["addPanel"]>[0]);
}

export function closePanel(id: PanelId) {
  const mg = isMinimized(id);
  if (mg) {
    const st = useMin.getState();
    st.set(st.groups.map((g) => (g.key === mg.key ? { ...g, ids: g.ids.filter((x) => x !== id) } : g)).filter((g) => g.ids.length));
  }
  const p = api?.getPanel(id);
  if (p) api!.removePanel(p);
}

export function togglePanel(id: PanelId) {
  if (isMinimized(id)) {
    openPanel(id);
    return;
  }
  if (isOpen(id)) {
    const p = api!.getPanel(id)!;
    if (p.api.isActive) closePanel(id);
    else p.api.setActive();
  } else openPanel(id);
}

export type Edge = "left" | "right" | "bottom";

export interface MinGroup {
  key: string;
  ids: PanelId[];
  active: PanelId;
  edge: Edge;
  size: number;
}

interface MinState {
  groups: MinGroup[];
  set: (g: MinGroup[]) => void;
}

const MIN = "fouspice.workspace.min.v1";

export const useMin = create<MinState>((set) => ({
  groups: (() => {
    try {
      return JSON.parse(localStorage.getItem(MIN) ?? "[]");
    } catch {
      return [];
    }
  })(),
  set: (groups) => set({ groups }),
}));

useMin.subscribe((s) => {
  try {
    localStorage.setItem(MIN, JSON.stringify(s.groups));
  } catch {
    /* ignore */
  }
});

export function minimizeGroup(group: DockviewGroupPanel, host: HTMLElement | null) {
  if (!api) return;
  const ids = group.panels.map((p) => p.id as PanelId);
  if (!ids.length) return;
  const r = group.element.getBoundingClientRect();
  const h = (host ?? document.body).getBoundingClientRect();
  const d = { left: r.left - h.left, right: h.right - r.right, bottom: h.bottom - r.bottom };
  const edge = (Object.keys(d) as Edge[]).reduce((a, b) => (d[b] < d[a] ? b : a));
  const size = Math.max(edge === "bottom" ? 160 : 240, edge === "bottom" ? r.height : r.width);
  const active = (group.activePanel?.id ?? ids[0]) as PanelId;
  for (const id of ids) closePanel(id);
  useMin.getState().set([...useMin.getState().groups, { key: `${Date.now()}`, ids, active, edge, size: Math.round(size) }]);
  saveCurrent();
}

export function restoreGroup(key: string, focus?: PanelId) {
  if (!api) return;
  const st = useMin.getState();
  const g = st.groups.find((x) => x.key === key);
  if (!g) return;
  st.set(st.groups.filter((x) => x.key !== key));
  const ref = api.getPanel("schematic") ?? api.panels[0];
  const direction = g.edge === "left" ? "left" : g.edge === "right" ? "right" : "below";
  const [first, ...rest] = g.ids;
  api.addPanel({
    id: first,
    component: first,
    title: PANEL_TITLES[first],
    ...(ref ? { position: { referencePanel: ref.id, direction } } : {}),
    ...(g.edge === "bottom" ? { initialHeight: g.size } : { initialWidth: g.size }),
  } as Parameters<DockviewApi["addPanel"]>[0]);
  for (const id of rest) api.addPanel({ id, component: id, title: PANEL_TITLES[id], position: { referencePanel: first, direction: "within" }, inactive: true } as Parameters<DockviewApi["addPanel"]>[0]);
  const grp = api.getPanel(first)?.group;
  if (grp) {
    const host = document.querySelector(".fs-dock")?.getBoundingClientRect();
    if (g.edge === "bottom") grp.api.setSize({ height: Math.min(g.size, (host?.height ?? 800) * 0.45) });
    else grp.api.setSize({ width: Math.min(g.size, (host?.width ?? 1400) * 0.3) });
  }
  api.getPanel(focus ?? g.active)?.api.setActive();
  saveCurrent();
}

export function isMinimized(id: PanelId) {
  return useMin.getState().groups.find((g) => g.ids.includes(id));
}
