import { useRef, useState } from "react";
import { useStore } from "../store";
import { BUILTINS, LibFile, parseLib } from "../library";
import { uid } from "../model";

const NO_LIB: LibFile[] = [];

export function LibraryPanel() {
  const lib = useStore((s) => s.doc.library ?? NO_LIB);
  const change = useStore((s) => s.change);
  const fileRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [paste, setPaste] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const add = (file: string, text: string) => {
    const { entries, errors } = parseLib(text);
    if (entries.length === 0) {
      setMsg(errors.join(" · "));
      return;
    }
    const clash = entries.filter((e) => BUILTINS.some((b) => b.name.toLowerCase() === e.name.toLowerCase()));
    const f: LibFile = { id: uid(), file, text, entries };
    change((d) => ({ ...d, library: [...(d.library ?? []), f] }));
    setMsg(
      `${entries.length} modèle(s) importé(s) depuis ${file}` +
        (clash.length ? ` · ${clash.map((c) => c.name).join(", ")} masqué(s) par la bibliothèque intégrée` : "") +
        (errors.length ? ` · ${errors.join(" · ")}` : ""),
    );
  };

  const total = lib.reduce((n, f) => n + f.entries.length, 0);

  return (
    <section className="panel">
      <h3>
        Modèles
        <span className="actions">
          <button className="ghost" onClick={() => fileRef.current?.click()} title="Importer un fichier .lib / .mod / .sub">
            Importer
          </button>
          <button className="ghost" onClick={() => setPaste(paste === null ? "" : null)} title="Coller un .model ou un .subckt">
            Coller
          </button>
          <button className="ghost" onClick={() => setOpen((o) => !o)}>
            {open ? "Masquer" : `Voir (${BUILTINS.length - 1 + total})`}
          </button>
        </span>
      </h3>
      {paste !== null && (
        <>
          <textarea
            className="libpaste"
            value={paste}
            spellCheck={false}
            placeholder={".model BC547B NPN(Is=… Bf=…)\nou\n.subckt OPA1612 1 2 3 4 5\n…\n.ends"}
            onChange={(e) => setPaste(e.target.value)}
          />
          <div className="row2">
            <button
              className="ghost"
              onClick={() => {
                add("collé", paste);
                setPaste(null);
              }}
            >
              Ajouter
            </button>
            <button className="ghost" onClick={() => setPaste(null)}>
              Annuler
            </button>
          </div>
        </>
      )}
      {msg && <p className="muted small">{msg}</p>}
      {open && (
        <div className="liblist">
          {lib.map((f) => (
            <div key={f.id} className="libfile">
              <div className="libhead">
                <b>{f.file}</b>
                <button
                  className="ghost icon xs"
                  title="Retirer ce fichier"
                  onClick={() => change((d) => ({ ...d, library: (d.library ?? []).filter((x) => x.id !== f.id) }))}
                >
                  ✕
                </button>
              </div>
              {f.entries.map((e) => (
                <div key={e.name} className="libent">
                  <span>{e.name}</span>
                  <em>
                    {e.type === "SUBCKT" ? `subckt ${e.pins?.length ?? 0} broches${e.pins?.length === 5 ? " → ampli-op (+ − V+ V− sortie)" : ""}` : e.type}
                  </em>
                </div>
              ))}
            </div>
          ))}
          <div className="libfile">
            <div className="libhead">
              <b>Intégrés</b>
            </div>
            {BUILTINS.filter((b) => b.name !== "IDEAL").map((b) => (
              <div key={b.name} className="libent">
                <span>{b.name}</span>
                <em>
                  {b.type}
                  {b.note ? ` · ${b.note}` : ""}
                </em>
              </div>
            ))}
          </div>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept=".lib,.mod,.sub,.cir,.txt,.lb,.spi,.inc,.mdl"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) add(f.name, await f.text());
          e.target.value = "";
        }}
      />
    </section>
  );
}
