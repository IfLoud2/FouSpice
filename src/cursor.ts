import { useStore } from "./store";
import { cursorFind, cursorValues } from "./engine";
import { parseSpice } from "./units";

export function activeTrace(): number {
  const { sim, cursor } = useStore.getState();
  const tr = sim.traces ?? [];
  const errs = sim.meta?.eval.traces ?? [];
  const ok = (i: number) => i >= 0 && i < tr.length && !errs[i];
  if (ok(cursor.trace)) return cursor.trace;
  const ac = sim.meta?.kind === "ac";
  if (sim.meta?.kind === "noise") for (let i = 0; i < tr.length; i++) if (ok(i)) return i;
  if (sim.batch && sim.batch.kind !== "step") {
    for (let i = 0; i < tr.length; i++) if (ok(i) && tr[i].step === 0 && (!ac || tr[i].unit === "dB")) return i;
  }
  for (let i = tr.length - 1; i >= 0; i--) if (ok(i) && (!ac || tr[i].unit === "dB")) return i;
  for (let i = tr.length - 1; i >= 0; i--) if (ok(i)) return i;
  return -1;
}

export async function placeCursor(which: "a" | "b", x: number) {
  const st = useStore.getState();
  const meta = st.sim.meta;
  if (!meta) return;
  const xc = Math.min(meta.x_max, Math.max(meta.x_min, x));
  st.setCursor({ [which]: xc, msg: null });
  try {
    const v = await cursorValues(meta.id, xc);
    if (useStore.getState().sim.meta?.id === meta.id) useStore.getState().setCursor(which === "a" ? { va: v } : { vb: v });
  } catch {
    /* ignore */
  }
}

export async function goLevel(forward = true, which: "a" | "b" = "a") {
  const st = useStore.getState();
  const meta = st.sim.meta;
  const i = activeTrace();
  if (!meta || i < 0) return;
  const lvl = parseSpice(st.cursor.level.replace(/db|°|%/gi, ""));
  if (lvl === null) {
    st.setCursor({ msg: "Niveau invalide" });
    return;
  }
  const cur = st.cursor[which];
  const span = meta.x_max - meta.x_min;
  const from = cur ?? (forward ? meta.x_min - span : meta.x_max + span);
  let x = await cursorFind(meta.id, i, "level", lvl, st.cursor.rel, from, forward, meta.x_min, meta.x_max);
  if (x === null && cur !== null) x = await cursorFind(meta.id, i, "level", lvl, st.cursor.rel, forward ? meta.x_min - span : meta.x_max + span, forward, meta.x_min, meta.x_max);
  if (x === null) {
    useStore.getState().setCursor({ msg: "Niveau jamais atteint sur cette courbe" });
    return;
  }
  await placeCursor(which, x);
}

export async function goExtremum(max: boolean, which: "a" | "b" = "a") {
  const st = useStore.getState();
  const meta = st.sim.meta;
  const i = activeTrace();
  if (!meta || i < 0) return;
  const [x0, x1] = st.cursor.view ?? [meta.x_min, meta.x_max];
  const x = await cursorFind(meta.id, i, max ? "max" : "min", 0, "abs", 0, true, x0, x1);
  if (x !== null) await placeCursor(which, x);
}
