import { create } from "zustand";

export type Lvl = "info" | "warn" | "error" | "debug";

export interface JEntry {
  id: number;
  t: number;
  lvl: Lvl;
  src: string;
  msg: string;
}

interface JState {
  entries: JEntry[];
  seen: number;
  netlist: string[];
  push: (lvl: Lvl, src: string, msg: string | string[]) => void;
  setNetlist: (l: string[]) => void;
  markSeen: () => void;
  clear: () => void;
}

let nextId = 1;
const CAP = 3000;

export const useJournal = create<JState>((set) => ({
  entries: [],
  seen: 0,
  netlist: [],
  push: (lvl, src, msg) =>
    set((s) => {
      const list = (Array.isArray(msg) ? msg : [msg]).filter((m) => m && m.trim());
      if (!list.length) return s;
      const t = Date.now();
      const add = list.map((m) => ({ id: nextId++, t, lvl, src, msg: m }));
      const entries = [...s.entries, ...add];
      return { entries: entries.length > CAP ? entries.slice(entries.length - CAP) : entries };
    }),
  setNetlist: (netlist) => set({ netlist }),
  markSeen: () => set((s) => ({ seen: s.entries.length ? s.entries[s.entries.length - 1].id : 0 })),
  clear: () => set({ entries: [], seen: 0 }),
}));

export const jlog = (lvl: Lvl, src: string, msg: string | string[]) => useJournal.getState().push(lvl, src, msg);

export function ngspiceLevel(line: string): Lvl {
  const l = line.toLowerCase();
  if (/error|singular|abort|fatal|unknown|doAnalyses|timestep too small/i.test(l)) return "error";
  if (l.includes("warning") && !l.includes("interpolated raw file")) return "warn";
  return "debug";
}

export function logOutput(lines: string[]) {
  const st = useJournal.getState();
  const groups: Record<Lvl, string[]> = { info: [], warn: [], error: [], debug: [] };
  for (const l of lines) groups[ngspiceLevel(l)].push(l.replace(/^! /, ""));
  st.push("debug", "ngspice", groups.debug);
  st.push("warn", "ngspice", groups.warn);
  st.push("error", "ngspice", groups.error);
}
