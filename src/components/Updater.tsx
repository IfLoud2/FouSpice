import { useEffect, useState } from "react";
import { create } from "zustand";
import { check, Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";
import { jlog } from "../journal";

type Phase = "idle" | "checking" | "none" | "available" | "downloading" | "ready" | "error";

interface UpdState {
  phase: Phase;
  version?: string;
  current?: string;
  notes?: string;
  got: number;
  total: number;
  error?: string;
  update?: Update;
  hidden: boolean;
}

export const useUpdater = create<UpdState>(() => ({ phase: "idle", got: 0, total: 0, hidden: false }));
const set = useUpdater.setState;

export async function checkUpdates(manual = false) {
  if (import.meta.env.DEV && !manual) return;
  set({ phase: "checking", error: undefined, hidden: false });
  try {
    const current = await getVersion();
    const u = await check();
    if (u) {
      set({ phase: "available", update: u, version: u.version, current, notes: u.body ?? "" });
      jlog("info", "mise à jour", `Version ${u.version} disponible (installée : ${current})`);
    } else set({ phase: "none", current, hidden: !manual });
  } catch (e) {
    const msg = /valid release JSON|404/i.test(String(e)) ? "aucune version publiée trouvée sur GitHub (ou pas de connexion)" : String(e);
    set({ phase: "error", error: msg, hidden: !manual });
    jlog("warn", "mise à jour", `Vérification impossible : ${e}`);
  }
}

export async function installUpdate() {
  const u = useUpdater.getState().update;
  if (!u) return;
  set({ phase: "downloading", got: 0, total: 0 });
  try {
    await u.downloadAndInstall((ev) => {
      if (ev.event === "Started") set({ total: ev.data.contentLength ?? 0 });
      else if (ev.event === "Progress") set((s) => ({ got: s.got + ev.data.chunkLength }));
      else if (ev.event === "Finished") set({ phase: "ready" });
    });
    set({ phase: "ready" });
    await relaunch();
  } catch (e) {
    set({ phase: "error", error: String(e) });
    jlog("error", "mise à jour", String(e));
  }
}

export function UpdateBanner() {
  const s = useUpdater();
  useEffect(() => {
    const t = window.setTimeout(() => checkUpdates(false), 3000);
    return () => window.clearTimeout(t);
  }, []);
  if (s.hidden || s.phase === "idle") return null;
  const close = () => set({ hidden: true });
  const pct = s.total ? Math.round((s.got / s.total) * 100) : null;
  return (
    <div className={`upd upd-${s.phase}`}>
      {s.phase === "checking" && <span>Recherche de mises à jour…</span>}
      {s.phase === "none" && <span>Fspice {s.current} est à jour.</span>}
      {s.phase === "available" && (
        <>
          <span>
            <b>Fspice {s.version}</b> est disponible (tu as {s.current}).
          </span>
          {s.notes && <details><summary>Nouveautés</summary><pre>{s.notes}</pre></details>}
          <button className="primary" onClick={installUpdate}>Installer et redémarrer</button>
        </>
      )}
      {s.phase === "downloading" && <span>Téléchargement {pct !== null ? `${pct} %` : "…"}</span>}
      {s.phase === "ready" && <span>Installation… Fspice va redémarrer.</span>}
      {s.phase === "error" && <span>Mise à jour impossible : {s.error}</span>}
      {s.phase !== "downloading" && s.phase !== "ready" && (
        <button className="x" onClick={close} title="Fermer">×</button>
      )}
    </div>
  );
}

export function VersionTag() {
  const [v, setV] = useState("");
  useEffect(() => {
    getVersion().then(setV).catch(() => setV(""));
  }, []);
  return v ? <span className="ver" title="Rechercher des mises à jour" onClick={() => checkUpdates(true)}>v{v}</span> : null;
}
