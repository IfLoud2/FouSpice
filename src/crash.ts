const shown: string[] = [];

function show(msg: string) {
  if (shown.includes(msg)) return;
  shown.push(msg);
  let box = document.getElementById("fs-crash");
  if (!box) {
    box = document.createElement("div");
    box.id = "fs-crash";
    box.style.cssText =
      "position:fixed;left:0;right:0;bottom:0;max-height:45vh;overflow:auto;z-index:99999;background:#fff4f4;border-top:3px solid #c00000;font:12px Consolas,monospace;color:#600;padding:8px 12px;white-space:pre-wrap";
    const bar = document.createElement("div");
    bar.style.cssText = "display:flex;gap:8px;align-items:center;margin-bottom:6px;font-family:Segoe UI,sans-serif";
    bar.innerHTML = "<b>Erreur Fspice</b>";
    const copy = document.createElement("button");
    copy.textContent = "Copier";
    copy.onclick = () => navigator.clipboard?.writeText(shown.join("\n\n"));
    const reset = document.createElement("button");
    reset.textContent = "Réinitialiser la disposition et recharger";
    reset.onclick = () => {
      try {
        Object.keys(localStorage).filter((k) => k.startsWith("fouspice.")).forEach((k) => localStorage.removeItem(k));
      } catch {}
      location.reload();
    };
    bar.append(copy, reset);
    box.append(bar);
    (document.body ?? document.documentElement).append(box);
  }
  const pre = document.createElement("div");
  pre.textContent = msg;
  pre.style.marginBottom = "8px";
  box.append(pre);
}

window.addEventListener("error", (e) => show(`${e.message}\n${e.error?.stack ?? `${e.filename}:${e.lineno}:${e.colno}`}`));
window.addEventListener("unhandledrejection", (e) => {
  const r = e.reason;
  if (r && typeof r === "object" && "stack" in r) show(`Promesse rejetée : ${(r as Error).message}\n${(r as Error).stack}`);
});

export function reportCrash(err: unknown, info?: string) {
  const e = err as Error;
  show(`${e?.message ?? String(err)}\n${e?.stack ?? ""}${info ? `\n${info}` : ""}`);
}
