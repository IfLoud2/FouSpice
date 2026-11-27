import { startSync } from "./sync";
import { Workspace } from "./components/Workspace";
import { togglePanel } from "./workspace";
import { jlog, logOutput, useJournal } from "./journal";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useStore } from "./store";
import { Toolbar } from "./components/Toolbar";
import { buildNetlist, topology } from "./netlist";
import { cancelSim, engineStatus, evalExprs, runSim, runSteps, simProgress } from "./engine";
import { expandTraces, planSteps, stepUnit, stepValues } from "./stepping";
import { BatchPlan, planCorners, planMc, planSens } from "./montecarlo";
import { useView } from "./view";
import { UpdateBanner } from "./components/Updater";
import { plan as makePlan, sweepUnit } from "./analysis";
import { Doc, Kind, KINDS, Rot, emptyDoc } from "./model";
import { installAutomation } from "./automation";
import { goExtremum, goLevel } from "./cursor";

const KEY_KIND: Record<string, Kind> = Object.fromEntries(
  (Object.keys(KINDS) as Kind[]).map((k) => [KINDS[k].key.toLowerCase(), k]),
);

const HINTS: Record<string, string> = {
  select: "Sélection — glisser pour déplacer, molette pour zoomer, clic droit glissé pour se déplacer",
  wire: "Fil — clic pour poser chaque coude, / pour changer le coude, Échap pour terminer",
  probe: "Sonde — clic sur un nœud = tension, clic sur un composant = courant",
  place: "Placement — clic pour poser, Espace ou Ctrl+R pour pivoter, Échap pour terminer",
};

function StatusHint() {
  const tool = useStore((s) => s.tool);
  const sim = useStore((s) => s.sim);
  if (sim.status === "running") return <span className="muted">Simulation en cours… {sim.progress.toFixed(0)} %</span>;
  return <span className="muted ellipsis">{tool.t === "place" ? `${KINDS[tool.kind].label} — ${HINTS.place}` : HINTS[tool.t]}</span>;
}

export default function App() {
  const doc = useStore((s) => s.doc);
  const engine = useStore((s) => s.engine);
  const dynDC = useStore((s) => s.dynDC);
  const topo = useMemo(() => topology(doc), [doc.parts, doc.wires]);
  const plan = useMemo(() => makePlan(doc, topo, doc.analysis.mode), [doc, topo]);
  const lastEval = useRef("");
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      const s = await engineStatus();
      if (!alive) return;
      useStore.getState().setEngine(s);
      if (s.loaded && !useJournal.getState().entries.some((e) => e.src === "moteur")) jlog("info", "moteur", `ngspice chargé : ${s.path ?? ""}`);
      else if (s.error) jlog("error", "moteur", s.error);
      if (!s.loaded && !s.error) setTimeout(poll, 250);
    };
    poll();
    installAutomation();
    startSync((cmd) => {
      const st = useStore.getState();
      if (cmd === "run") runRef.current();
      else if (cmd === "undo") st.undo();
      else if (cmd === "redo") st.redo();
    });
    return () => {
      alive = false;
    };
  }, []);

  const runRef = useRef<() => void>(() => {});
  const run = useCallback(async () => {
    const st = useStore.getState();
    if (st.sim.status === "running") {
      cancelSim();
      return;
    }
    const mode = st.doc.analysis.mode;
    const topo0 = topology(st.doc);
    const mc = st.doc.analysis.mc?.on ? st.doc.analysis.mc : null;
    const stepping = !mc && st.doc.analysis.step.on;
    let bp: BatchPlan | null = null;
    if (mc) bp = mc.kind === "wc" ? planSens(st.doc, topo0, mode) : planMc(st.doc, topo0, mode);
    else if (stepping) {
      const sp = planSteps(st.doc, topo0, mode);
      const cfg = st.doc.analysis.step;
      bp = { ...sp, batch: { kind: "step", param: sp.labels[0]?.split("=")[0] ?? cfg.part, unit: stepUnit(st.doc, cfg), values: stepValues(cfg).values, log: cfg.mode === "log" } };
    }
    const pl = bp ? bp.base : makePlan(st.doc, topo0, mode);
    const nl = pl.netlist;
    const errs = [...nl.errors, ...(bp?.errors ?? [])];
    const MODE_FR = { tran: "transitoire", ac: "AC", dc: "balayage DC", noise: "bruit" } as const;
    const what = !bp ? "" : bp.batch.kind === "mc" ? ` · Monte Carlo ${bp.netlists.length} tirages` : bp.batch.kind === "wc" ? ` · pire cas (${bp.batch.parts?.length ?? 0} composants)` : ` · ${bp.netlists.length} pas (${st.doc.analysis.step.part})`;
    useJournal.getState().setNetlist(bp?.netlists[0] ?? nl.lines);
    jlog("info", "sim", `Simulation ${MODE_FR[mode]}${what} · ${nl.lines.length} lignes de netlist`);
    if (mc && st.doc.analysis.step.on) jlog("warn", "sim", "Balayage de paramètre ignoré pendant Monte Carlo / pire cas");
    jlog("warn", "netlist", nl.warnings);
    jlog("error", "netlist", errs);
    const rowErr = Object.values(pl.rowErrors ?? {});
    jlog("warn", "courbes", rowErr);
    if (errs.length) {
      st.setSim({ status: "error", error: errs.join("\n"), warnings: nl.warnings, meta: undefined, batch: undefined });
      return;
    }
    st.setSim({ status: "running", progress: 0, error: undefined, warnings: nl.warnings });
    const timer = window.setInterval(async () => {
      const p = await simProgress();
      useStore.getState().setSim({ progress: p });
    }, 150);
    try {
      if (bp) {
        let batch = bp.batch;
        let run = bp;
        if (batch.kind === "wc") {
          const m1 = await runSteps(bp.netlists, bp.labels, pl.exprs);
          logOutput(m1.output);
          const nominal = (m1.steps[0]?.meas ?? []).map((m) => m.value);
          const sens = nominal.map((nom, m) => m1.steps.slice(1).map((s) => (nom === null || s.meas[m]?.value == null ? null : s.meas[m].value! - nom)));
          run = planCorners(st.doc, topo0, mode, nominal, sens);
          batch = run.batch;
          jlog("info", "sim", `Pire cas : sensibilités calculées, ${run.netlists.length - 1} coins à simuler`);
        }
        const meta = await runSteps(run.netlists, run.labels, pl.exprs);
        const T = pl.traces.length;
        const traces = expandTraces(pl.traces, meta.steps.map((s) => s.label), batch.kind === "mc");
        const expanded = { ...meta, eval: { ...meta.eval, traces: traces.map((_, i) => meta.eval.traces[i % T] ?? null) } };
        const stepErr = meta.steps.filter((s) => s.error).map((s) => `${s.label} : ${s.error}`);
        logOutput(meta.output);
        jlog("error", "pas", stepErr);
        jlog("info", "sim", `Terminé en ${meta.ms} ms · ${meta.points.toLocaleString("fr-BE")} points × ${meta.steps.length} ${batch.kind === "mc" ? "tirages" : "pas"}`);
        lastEval.current = "";
        if (batch.kind !== "step") useView.getState().setView(batch.kind === "mc" ? "hist" : "wc");
        useStore.getState().setSim({ status: "done", meta: expanded, mode, traces, meas: pl.meas, refs: pl.exprs.refs, xUnit: sweepUnit(st.doc, mode), batch, warnings: [...nl.warnings, ...meta.log, ...stepErr] });
      } else {
        const meta = await runSim(nl.lines, pl.exprs);
        lastEval.current = JSON.stringify(pl.exprs);
        logOutput(meta.output);
        jlog("error", "expression", meta.eval.traces.map((e, i) => (e ? `${pl.traces[i]?.expr} : ${e}` : "")));
        jlog("error", "mesure", meta.eval.meas.map((m, i) => (m.error ? `${pl.meas[i]?.expr} : ${m.error}` : "")));
        if (mode === "noise") {
          const on = meta.op["onoise_total"];
          const inn = meta.op["inoise_total"];
          if (on !== undefined) jlog("info", "bruit", `Bruit total en sortie ${on.toExponential(3)} V RMS${inn !== undefined ? ` · ramené en entrée ${inn.toExponential(3)}` : ""}`);
        }
        jlog("info", "sim", `Terminé en ${meta.ms} ms · ${meta.points.toLocaleString("fr-BE")} points`);
        useStore.getState().setSim({ status: "done", meta, mode, traces: pl.traces, meas: pl.meas, refs: pl.exprs.refs, xUnit: sweepUnit(st.doc, mode), batch: undefined, warnings: [...nl.warnings, ...meta.log] });
      }
    } catch (e) {
      jlog("error", "ngspice", String(e).split("\n"));
      useStore.getState().setSim({ status: "error", error: String(e) });
    } finally {
      window.clearInterval(timer);
    }
  }, []);

  useEffect(() => {
    const onErr = (e: ErrorEvent) => jlog("error", "app", `${e.message} (${e.filename?.split("/").pop()}:${e.lineno})`);
    const onRej = (e: PromiseRejectionEvent) => jlog("error", "app", String(e.reason?.message ?? e.reason));
    window.addEventListener("error", onErr);
    window.addEventListener("unhandledrejection", onRej);
    if (!(window as unknown as { __fsStarted?: boolean }).__fsStarted) jlog("info", "app", "Fspice démarré");
    (window as unknown as { __fsStarted?: boolean }).__fsStarted = true;
    return () => {
      window.removeEventListener("error", onErr);
      window.removeEventListener("unhandledrejection", onRej);
    };
  }, []);

  runRef.current = run;
  (window as unknown as { __fsRun?: () => Promise<void> }).__fsRun = run;

  useEffect(() => {
    if (!dynDC || !engine.loaded) return;
    const h = window.setTimeout(async () => {
      const st = useStore.getState();
      if (st.sim.status === "running") return;
      const nl = buildNetlist(doc, topo, "op");
      if (nl.errors.length) {
        st.setOp(null);
        return;
      }
      try {
        const m = await runSim(nl.lines);
        useStore.getState().setOp(m.op);
      } catch {
        useStore.getState().setOp(null);
      }
    }, 180);
    return () => window.clearTimeout(h);
  }, [dynDC, doc, topo, engine.loaded]);

  useEffect(() => {
    const st = useStore.getState();
    const sim = st.sim;
    if (sim.status !== "done" || !sim.meta || sim.mode !== doc.analysis.mode || sim.meta.steps.length > 0) return;
    const key = JSON.stringify(plan.exprs);
    if (key === lastEval.current) return;
    const h = window.setTimeout(async () => {
      try {
        const r = await evalExprs(sim.meta!.id, plan.exprs);
        lastEval.current = key;
        const cur = useStore.getState().sim;
        if (cur.meta?.id !== sim.meta!.id) return;
        useStore.getState().setSim({ meta: { ...cur.meta!, names: r.names, eval: r.eval }, traces: plan.traces, meas: plan.meas, refs: plan.exprs.refs });
      } catch {
        lastEval.current = key;
      }
    }, 250);
    return () => window.clearTimeout(h);
  }, [plan, doc.analysis.mode]);

  const save = useCallback(() => {
    const d = useStore.getState().doc;
    const blob = new Blob([JSON.stringify(d, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "circuit.fsp.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, []);

  const openFile = useCallback(() => fileRef.current?.click(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector(".modal-back")) return;
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "j") {
        e.preventDefault();
        togglePanel("journal");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && k === "i") {
        e.preventDefault();
        togglePanel("interp");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (k === "l" || k === "m")) {
        e.preventDefault();
        if (k === "l") goLevel(!e.shiftKey);
        else goExtremum(!e.shiftKey);
        return;
      }
      if ((e.target as HTMLElement)?.closest("input,select,textarea")) return;
      const st = useStore.getState();
      if (e.ctrlKey || e.metaKey) {
        if (k === "z" && !e.shiftKey) st.undo();
        else if (k === "y" || (k === "z" && e.shiftKey)) st.redo();
        else if (k === "s") save();
        else if (k === "a") st.setMulti([...st.doc.parts.map((p) => p.id), ...st.doc.wires.map((w) => w.id)]);
        else if (k === "o") openFile();
        else if (k === "r") st.tool.t === "place" ? st.setTool({ ...st.tool, rot: ((st.tool.rot + 1) % 4) as Rot }) : st.rotateSel();
        else return;
        e.preventDefault();
        return;
      }
      if (e.key === "F9") {
        e.preventDefault();
        run();
      } else if (e.key === "F3") {
        e.preventDefault();
        st.setTool({ t: "wire" });
      } else if (e.key === "F4") {
        e.preventDefault();
        st.setTool({ t: "place", kind: "NET", rot: 0 });
      } else if (e.key === "F5") {
        e.preventDefault();
        st.deleteSel();
      } else if (e.key === "Escape") {
        st.setTool({ t: "select" });
        if (st.multi.length) st.select(null);
      }
      else if (e.key === "Delete" || e.key === "Backspace") st.deleteSel();
      else if (e.key === " ") {
        e.preventDefault();
        const t = st.tool;
        if (t.t === "place") st.setTool({ ...t, rot: ((t.rot + 1) % 4) as Rot });
        else st.rotateSel();
      } else if (k === "w") st.setTool({ t: "wire" });
      else if (k === "p") st.setTool({ t: "probe" });
      else if (k === "f") window.dispatchEvent(new Event("fs:fit"));
      else if (KEY_KIND[k]) st.setTool({ t: "place", kind: KEY_KIND[k], rot: 0 });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run, save, openFile]);


  return (
    <div className="app" style={{ gridTemplateRows: "118px 1fr 24px" }}>
      <UpdateBanner />
      <Toolbar
        onRun={run}
        onOpen={openFile}
        onSave={save}
        onNew={() => {
          const st = useStore.getState();
          st.load(emptyDoc());
          st.setSim({ status: "idle", meta: undefined, traces: undefined, meas: undefined, error: undefined, warnings: [] });
        }}
      />
      <main className="work dockhost">
        <Workspace />
      </main>
      <footer className="status">
        <span className="engine">{engine.loaded ? "Prêt" : engine.error ? "ngspice introuvable" : "Chargement de ngspice…"}</span>
        <span className="sephint" />
        <StatusHint />
        {engine.error && <span className="muted ellipsis" title={engine.error}>{engine.error.split("\n")[0]}</span>}
        <span className="spacer" />
        <span className="muted">
          {doc.parts.filter((p) => p.kind !== "GND" && p.kind !== "NET").length} composants · {doc.wires.length} fils · {topo.netPos.size} nœuds
        </span>
      </footer>
      <input
        ref={fileRef}
        type="file"
        accept=".json,.fsp"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            const d = JSON.parse(await f.text()) as Doc;
            if (d.version !== 1 || !Array.isArray(d.parts)) throw new Error("format");
            useStore.getState().load(d);
            setTimeout(() => window.dispatchEvent(new Event("fs:fit")), 50);
          } catch {
            useStore.getState().setSim({ status: "error", error: "Fichier invalide (format .fsp.json attendu)" });
          }
          e.target.value = "";
        }}
      />
    </div>
  );
}
