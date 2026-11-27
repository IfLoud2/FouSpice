import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useStore } from "./store";
import { buildNetlist, topology } from "./netlist";
import { plan, sweepUnit } from "./analysis";
import { planSteps } from "./stepping";
import { fetchWindow, fft, inTauri, interpret, runSim, runSteps, FftWin, InterpMode } from "./engine";
import { Doc } from "./model";
import { stats } from "./montecarlo";
import { jlog, logOutput, useJournal } from "./journal";

interface Req {
  id: number;
  cmd: string;
  args?: Record<string, unknown>;
}

function validateDoc(d: unknown): Doc {
  const doc = d as Doc;
  if (!doc || doc.version !== 1 || !Array.isArray(doc.parts) || !Array.isArray(doc.wires) || !Array.isArray(doc.probes) || !doc.analysis)
    throw new Error("Doc invalide : attendu {version:1, parts, wires, probes, analysis}");
  return doc;
}

async function simulate(mode?: "tran" | "ac" | "dc" | "noise" | "op", points = 400) {
  const st = useStore.getState();
  const doc = st.doc;
  const m = mode ?? doc.analysis.mode;
  const t = topology(doc);
  if (m === "op") {
    const nl = buildNetlist(doc, t, "op");
    if (nl.errors.length) return { ok: false, errors: nl.errors, netlist: nl.lines };
    const meta = await runSim(nl.lines);
    return { ok: true, kind: "op", op: meta.op, warnings: nl.warnings };
  }
  if (doc.analysis.step.on) {
    const sp = planSteps(doc, t, m);
    const errs = [...sp.base.netlist.errors, ...sp.errors];
    if (errs.length) return { ok: false, errors: errs, rowErrors: sp.base.rowErrors };
    const meta = await runSteps(sp.netlists, sp.labels, sp.base.exprs);
    return {
      ok: true,
      kind: meta.kind,
      ms: meta.ms,
      steps: meta.steps.map((s) => ({
        label: s.label,
        error: s.error,
        meas: sp.base.meas.map((mm, i) => ({ expr: mm.expr, unit: mm.unit, value: s.meas[i]?.value ?? null, error: s.meas[i]?.error ?? null })),
      })),
      note: "Balayage : lance F9 dans l'app pour voir la famille de courbes",
    };
  }
  const pl = plan(doc, t, m);
  const nl = pl.netlist;
  if (nl.errors.length) return { ok: false, errors: nl.errors, rowErrors: pl.rowErrors, warnings: nl.warnings, netlist: nl.lines };
  useJournal.getState().setNetlist(nl.lines);
  jlog("info", "auto", `Simulation ${m} lancée par l'automatisation (${nl.lines.length} lignes)`);
  const meta = await runSim(nl.lines, pl.exprs);
  logOutput(meta.output);
  jlog("info", "auto", `Terminé en ${meta.ms} ms`);
  if (m === doc.analysis.mode)
    st.setSim({ status: "done", meta, mode: m, traces: pl.traces, meas: pl.meas, refs: pl.exprs.refs, xUnit: sweepUnit(st.doc, m), warnings: [...nl.warnings, ...meta.log], error: undefined });
  const okIdx = pl.traces.map((_, i) => i).filter((i) => !meta.eval.traces[i]);
  const w = okIdx.length
    ? await fetchWindow(meta.id, meta.x_min, meta.x_max, Math.max(16, Math.min(4096, Math.ceil(points / 2))), okIdx)
    : { x: new Float64Array(), ys: [] as Float32Array[] };
  const traces = pl.traces.map((tr, i) => {
    const err = meta.eval.traces[i];
    if (err) return { expr: tr.expr, error: err };
    const y = w.ys[okIdx.indexOf(i)];
    let mn = Infinity, mx = -Infinity;
    for (const v of y) {
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    return { expr: tr.expr, unit: tr.unit, plot: tr.plot, min: mn, max: mx, last: y[y.length - 1] };
  });
  const meas = pl.meas.map((mm, i) => ({ expr: mm.expr, unit: mm.unit, value: meta.eval.meas[i]?.value ?? null, error: meta.eval.meas[i]?.error ?? null }));
  const header = [meta.kind === "ac" || meta.kind === "noise" ? "freq_Hz" : meta.kind === "dc" ? `sweep_${sweepUnit(st.doc, m)}` : "time_s", ...okIdx.map((i) => pl.traces[i].expr)].join(",");
  const rows: string[] = [header];
  for (let k = 0; k < w.x.length; k++) rows.push([w.x[k].toPrecision(6), ...w.ys.map((y) => y[k].toPrecision(6))].join(","));
  return { ok: true, kind: meta.kind, points: meta.points, ms: meta.ms, traces, meas, rowErrors: pl.rowErrors, warnings: [...nl.warnings, ...meta.log], csv: rows.join("\n") };
}

async function handle(req: Req): Promise<unknown> {
  const st = useStore.getState();
  const a = req.args ?? {};
  switch (req.cmd) {
    case "ping":
      return { ok: true, engine: st.engine };
    case "get_doc":
      return st.doc;
    case "set_doc": {
      st.load(validateDoc(a.doc));
      setTimeout(() => window.dispatchEvent(new Event("fs:fit")), 50);
      return { ok: true };
    }
    case "netlist": {
      const t = topology(st.doc);
      const md = (a.mode as "tran" | "ac" | "dc" | "noise" | "op") ?? st.doc.analysis.mode;
      if (md === "op") {
        const nl = buildNetlist(st.doc, t, "op");
        return { lines: nl.lines, errors: nl.errors, warnings: nl.warnings };
      }
      const pl = plan(st.doc, t, md);
      return { lines: pl.netlist.lines, errors: pl.netlist.errors, warnings: pl.netlist.warnings, traces: pl.exprs.traces, meas: pl.exprs.meas, rowErrors: pl.rowErrors };
    }
    case "simulate":
      return simulate(a.mode as "tran" | "ac" | "dc" | "noise" | "op" | undefined, (a.points as number) ?? 400);
    case "run_netlist": {
      const lines = String(a.netlist ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const meta = await runSim(lines);
      return { ok: true, kind: meta.kind, names: meta.names, points: meta.points, op: meta.op, ms: meta.ms };
    }
    case "interpret": {
      const sim = st.sim;
      if (!sim.meta || !sim.traces?.length) throw new Error("Aucun résultat : lance d'abord simulate");
      const want = a.trace ? String(a.trace).toLowerCase() : null;
      const list = sim.traces.map((t, i) => ({ t, i })).filter(({ i }) => !sim.meta!.eval.traces[i]);
      const pick = want ? list.filter(({ t }) => t.expr.toLowerCase() === want || t.label.toLowerCase() === want) : list;
      if (!pick.length) throw new Error(`Courbe introuvable. Disponibles : ${list.map(({ t }) => t.expr).join(", ")}`);
      const out = [];
      for (const { t } of pick) {
        const u = t.unit === "dB" || t.unit === "°" || !t.unit ? "V" : t.unit;
        const uu = sim.meta.kind === "dc" ? `${u}|${sim.xUnit ?? "V"}` : u;
        out.push({ trace: t.expr, ...(await interpret(sim.meta.id, t.expr, sim.refs ?? {}, (a.mode as InterpMode) ?? "auto", uu)) });
      }
      return out;
    }
    case "fft": {
      const sim = st.sim;
      if (!sim.meta || sim.meta.kind !== "tran" || !sim.traces?.length) throw new Error("Lance d'abord une simulation transitoire");
      const want = a.trace ? String(a.trace).toLowerCase() : null;
      const list = sim.traces.filter((_, i) => !sim.meta!.eval.traces[i]);
      const tr = want ? list.find((t) => t.expr.toLowerCase() === want || t.label.toLowerCase() === want) : list[list.length - 1];
      if (!tr) throw new Error(`Courbe introuvable. Disponibles : ${list.map((t) => t.expr).join(", ")}`);
      const span = sim.meta.x_max - sim.meta.x_min;
      const t0 = typeof a.t0 === "number" ? a.t0 : sim.meta.x_min + 0.25 * span;
      const t1 = typeof a.t1 === "number" ? a.t1 : sim.meta.x_max;
      const r = await fft(sim.meta.id, tr.expr, sim.refs ?? {}, t0, t1, ((a.window as FftWin) ?? "blackman"));
      return { trace: tr.expr, t0: r.t0, t1: r.t1, n: r.n, df: r.df, dc: r.dc, fund: r.fund, amp1: r.amp1, thd_percent: r.thd, periods: r.periods, harmonics: r.harmonics };
    }
    case "run": {
      if (a.doc) st.load(validateDoc(a.doc));
      if (a.mode) st.change((d) => ({ ...d, analysis: { ...d.analysis, mode: a.mode as Doc["analysis"]["mode"] } }), false);
      const go = (window as unknown as { __fsRun?: () => Promise<void> }).__fsRun;
      if (!go) throw new Error("interface non prête");
      await go();
      return runSummary();
    }
    case "errors":
      return (window as unknown as { __fsErrors?: string[] }).__fsErrors ?? [];
    case "undo":
      st.undo();
      return { ok: true };
    default:
      throw new Error(`Commande inconnue : ${req.cmd}`);
  }
}

let installed = false;

export function installAutomation() {
  if (installed || !inTauri) return;
  installed = true;
  const w = window as unknown as { __fsErrors?: string[] };
  w.__fsErrors = [];
  const push = (m: string) => {
    w.__fsErrors!.push(m);
    if (w.__fsErrors!.length > 50) w.__fsErrors!.shift();
  };
  window.addEventListener("error", (e) => push(`${e.message} @ ${e.filename}:${e.lineno}`));
  window.addEventListener("unhandledrejection", (e) => push(`rejection: ${String(e.reason?.stack ?? e.reason)}`));
  listen<Req>("fs-auto", async (ev) => {
    const req = ev.payload;
    let reply: { id: number; ok: boolean; data?: unknown; error?: string };
    try {
      reply = { id: req.id, ok: true, data: await handle(req) };
    } catch (e) {
      reply = { id: req.id, ok: false, error: e instanceof Error ? e.message : String(e) };
    }
    await invoke("auto_reply", { id: req.id, payload: JSON.stringify(reply) });
  });
}

function runSummary() {
  const sim = useStore.getState().sim;
  if (sim.status === "error") return { ok: false, error: sim.error };
  const meta = sim.meta;
  if (!meta) return { ok: false, error: "aucun résultat" };
  const meas = sim.meas ?? [];
  const b = sim.batch;
  const col = (i: number) => meta.steps.map((s) => (s.error ? null : s.meas[i]?.value ?? null));
  const base = { ok: true, kind: meta.kind, points: meta.points, ms: meta.ms, warnings: sim.warnings.slice(0, 20), op: meta.kind === "noise" ? meta.op : undefined };
  if (!b) return { ...base, meas: meas.map((m, i) => ({ expr: m.expr, unit: m.unit, value: meta.eval.meas[i]?.value ?? null, error: meta.eval.meas[i]?.error ?? null })) };
  if (b.kind === "step") return { ...base, batch: "step", param: b.param, unit: b.unit, values: b.values, meas: meas.map((m, i) => ({ expr: m.expr, unit: m.unit, values: col(i) })) };
  if (b.kind === "mc")
    return {
      ...base,
      batch: "mc",
      runs: meta.steps.length,
      parts: b.parts?.map((p, j) => `${p} ±${+((b.tols?.[j] ?? 0) * 100).toPrecision(3)}%`),
      meas: meas.map((m, i) => {
        const v = col(i);
        return { expr: m.expr, unit: m.unit, nominal: v[0], ...stats(v.filter((x): x is number => x !== null)) };
      }),
    };
  return {
    ...base,
    batch: "wc",
    parts: b.parts,
    meas: meas.map((m, i) => {
      const at = (dir: "max" | "min") => {
        const c = b.corners?.find((k) => k.meas === i && k.dir === dir);
        return c ? meta.steps[c.run]?.meas[i]?.value ?? null : null;
      };
      return { expr: m.expr, unit: m.unit, nominal: b.nominal?.[i] ?? null, min: at("min"), max: at("max"), sens: Object.fromEntries((b.parts ?? []).map((p, j) => [p, b.sens?.[i]?.[j] ?? null])) };
    }),
  };
}
