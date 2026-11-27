import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow, WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { inTauri } from "./engine";
import { useStore } from "./store";
import { useView } from "./view";
import { useJournal } from "./journal";
import { useLayout } from "./layout";
import { PANEL_TITLES, PanelId, closePanel, openPanel } from "./workspace";

type StoreName = "main" | "view" | "journal" | "layout";
type AnyStore = { getState: () => object; setState: (p: object) => void; subscribe: (fn: (s: object, prev: object) => void) => () => void };

const STORES: Record<StoreName, { store: AnyStore; keys: string[] }> = {
  main: { store: useStore as unknown as AnyStore, keys: ["doc", "sim", "cursor", "op", "dynDC", "engine", "sel", "multi"] },
  view: { store: useView as unknown as AnyStore, keys: ["view", "interp", "mode", "fftWin", "fftLog", "fftDb"] },
  journal: { store: useJournal as unknown as AnyStore, keys: ["entries", "netlist"] },
  layout: { store: useLayout as unknown as AnyStore, keys: ["detached"] },
};

export const label = (() => {
  try {
    return inTauri ? getCurrentWebviewWindow().label : "main";
  } catch {
    return "main";
  }
})();

export const isMain = label === "main";

let applying = false;
let started = false;

function pick(s: object, keys: string[]) {
  const o: Record<string, unknown> = {};
  for (const k of keys) o[k] = (s as Record<string, unknown>)[k];
  return o;
}

export function startSync(onCmd?: (cmd: string) => void) {
  if (!inTauri || started) return;
  started = true;
  for (const [name, { store, keys }] of Object.entries(STORES) as [StoreName, (typeof STORES)[StoreName]][]) {
    store.subscribe((s, prev) => {
      if (applying) return;
      const patch: Record<string, unknown> = {};
      let any = false;
      for (const k of keys) {
        const v = (s as Record<string, unknown>)[k];
        if (v !== (prev as Record<string, unknown>)[k]) {
          patch[k] = v;
          any = true;
        }
      }
      if (any) emit("fs-sync", { from: label, store: name, patch });
    });
  }
  listen<{ from: string; store: StoreName; patch: object }>("fs-sync", (e) => {
    if (e.payload.from === label) return;
    applying = true;
    try {
      STORES[e.payload.store].store.setState(e.payload.patch);
    } finally {
      applying = false;
    }
  });
  listen<{ from: string; to?: string }>("fs-hello", (e) => {
    if (!isMain || e.payload.from === label) return;
    for (const [name, { store, keys }] of Object.entries(STORES)) emit("fs-sync", { from: label, store: name, patch: pick(store.getState(), keys) });
  });
  listen<{ from: string; cmd: string }>("fs-cmd", (e) => {
    if (e.payload.from === label) return;
    if (isMain && e.payload.cmd.startsWith("open:")) {
      openPanel(e.payload.cmd.slice(5) as PanelId);
      return;
    }
    if (e.payload.from === label) return;
    if (isMain && onCmd) onCmd(e.payload.cmd);
  });
  if (!isMain) emit("fs-hello", { from: label });
}

export const sendCmd = (cmd: string) => emit("fs-cmd", { from: label, cmd });

export async function detach(p: PanelId) {
  if (!inTauri) return;
  const existing = await WebviewWindow.getByLabel(p);
  if (existing) {
    await existing.setFocus();
    return;
  }
  const big = p === "results" || p === "schematic";
  const w = new WebviewWindow(p, {
    url: `index.html#${p}`,
    title: `Fspice — ${PANEL_TITLES[p]}`,
    width: big ? 1200 : 460,
    height: big ? 720 : 820,
    minWidth: 280,
    minHeight: 200,
    dragDropEnabled: false,
  });
  useLayout.getState().setDetached(p, true);
  if (isMain) {
    closePanel(p);
    rememberDetachedLazy(p, true);
  }
  const back = () => {
    useLayout.getState().setDetached(p, false);
    if (isMain) {
      openPanel(p);
      rememberDetachedLazy(p, false);
    }
  };
  w.once("tauri://error", back);
  w.once("tauri://destroyed", back);
}

function rememberDetachedLazy(p: PanelId, on: boolean) {
  import("./components/Workspace").then((m) => m.rememberDetached(p, on));
}

export async function redock() {
  if (!inTauri) return;
  await getCurrentWebviewWindow().close();
}
