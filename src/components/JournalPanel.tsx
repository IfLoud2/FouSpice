import { useEffect, useMemo, useRef, useState } from "react";
import { Lvl, useJournal } from "../journal";

const LVL: Record<Lvl, string> = { info: "Info", warn: "Avert.", error: "Erreur", debug: "Détail" };

const hhmmss = (t: number) => new Date(t).toLocaleTimeString("fr-BE", { hour12: false });

export function JournalPanel() {
  const entries = useJournal((s) => s.entries);
  const markSeen = useJournal((s) => s.markSeen);
  const clear = useJournal((s) => s.clear);
  const [show, setShow] = useState<Record<Lvl, boolean>>({ info: true, warn: true, error: true, debug: false });
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const list = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return entries.filter((e) => show[e.lvl] && (!ql || e.msg.toLowerCase().includes(ql) || e.src.includes(ql)));
  }, [entries, show, q]);
  useEffect(() => {
    markSeen();
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries.length, markSeen]);
  const count = (l: Lvl) => entries.filter((e) => e.lvl === l).length;
  const copy = () => navigator.clipboard?.writeText(list.map((e) => `${hhmmss(e.t)} [${LVL[e.lvl]}] ${e.src}: ${e.msg}`).join("\n"));
  return (
    <div className="journal">
      <div className="j-bar">
        {(["error", "warn", "info", "debug"] as Lvl[]).map((l) => (
          <label key={l} className={`j-f jf-${l}`}>
            <input type="checkbox" checked={show[l]} onChange={(e) => setShow({ ...show, [l]: e.target.checked })} />
            {l === "debug" ? "Sortie ngspice complète" : LVL[l]} <span>{count(l)}</span>
          </label>
        ))}
        <input className="j-q" placeholder="Filtrer…" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="spacer" />
        <button className="btn-interp" onClick={copy} title="Copier les lignes affichées">
          Copier
        </button>
        <button className="btn-interp" onClick={clear}>
          Effacer
        </button>
      </div>
      <div className="j-list" ref={box}>
        {list.length === 0 && <div className="muted pad">Rien à afficher.</div>}
        {list.map((e) => (
          <div key={e.id} className={`j-row jr-${e.lvl}`}>
            <span className="j-t">{hhmmss(e.t)}</span>
            <span className="j-l">{LVL[e.lvl]}</span>
            <span className="j-s">{e.src}</span>
            <span className="j-m">{e.msg}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function NetlistPanel() {
  const lines = useJournal((s) => s.netlist);
  return (
    <div className="journal">
      <div className="j-bar">
        <span className="muted">Netlist envoyée à ngspice lors de la dernière simulation{lines.length ? ` · ${lines.length} lignes` : ""}</span>
        <span className="spacer" />
        <button className="btn-interp" onClick={() => navigator.clipboard?.writeText(lines.join("\n"))} disabled={!lines.length}>
          Copier
        </button>
      </div>
      <pre className="j-net">
        {lines.map((l, i) => (
          <div key={i} className={l.startsWith("*") ? "c" : l.startsWith(".") ? "d" : ""}>
            <i>{i + 1}</i>
            {l}
          </div>
        ))}
      </pre>
    </div>
  );
}
