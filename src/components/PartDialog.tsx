import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import { KINDS, Part } from "../model";
import { PartFields, PatchCtx } from "./Inspector";
import { buildNetlist, topology } from "../netlist";

export function PartDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const orig = useStore((s) => s.doc.parts.find((p) => p.id === id));
  const [draft, setDraft] = useState<Part | null>(orig ? structuredClone(orig) : null);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  const apply = (close: boolean) => {
    if (draft && orig) {
      const st = useStore.getState();
      if (JSON.stringify(draft) !== JSON.stringify(orig)) {
        st.snapshot();
        st.updatePart(id, { ...draft, id }, false);
      }
    }
    if (close) onClose();
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      } else if (e.key === "Enter" && !(e.target as HTMLElement)?.closest("textarea")) {
        e.stopPropagation();
        e.preventDefault();
        apply(true);
      }
    };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  });

  useEffect(() => {
    const all = box.current?.querySelectorAll<HTMLInputElement>("input:not([type=checkbox]), textarea, select");
    const k = orig?.kind;
    const f = all?.[k === "R" || k === "C" || k === "L" ? 1 : 0];
    f?.focus();
    if (f instanceof HTMLInputElement) f.select();
  }, []);

  if (!orig || !draft) return null;
  const def = KINDS[draft.kind];
  const changed = JSON.stringify(draft) !== JSON.stringify(orig);

  let line = "";
  try {
    const doc = useStore.getState().doc;
    const d2 = { ...doc, parts: doc.parts.map((p) => (p.id === id ? draft : p)) };
    const nl = buildNetlist(d2, topology(d2), "op");
    const nm = draft.name.toLowerCase();
    const i = nl.lines.findIndex((l) => {
      const h = l.split(/\s+/)[0].toLowerCase();
      return h === nm || h === `x${nm}` || h === `e${nm}`;
    });
    if (i >= 0) {
      line = nl.lines[i];
      let j = i + 1;
      while (j < nl.lines.length && nl.lines[j].startsWith("+")) line += "\n" + nl.lines[j++];
    }
  } catch {
    line = "";
  }

  const style = pos ? { left: pos.x, top: pos.y, transform: "none" } : undefined;
  return (
    <div className="modal-back" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" ref={box} style={style} role="dialog" aria-label={def.label}>
        <div
          className="dlg-title"
          onPointerDown={(e) => {
            const r = box.current!.getBoundingClientRect();
            drag.current = { x: e.clientX, y: e.clientY, ox: r.left, oy: r.top };
            (e.target as HTMLElement).setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d) setPos({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y });
          }}
          onPointerUp={() => (drag.current = null)}
        >
          <span>
            {def.label} — {orig.name || "sans nom"}
          </span>
          <button className="x" onClick={onClose} title="Annuler (Échap)">
            ×
          </button>
        </div>
        <div className="dlg-body">
          <PatchCtx.Provider value={(_id, p) => setDraft((d) => (d ? { ...d, ...p } : d))}>
            <PartFields part={draft} />
          </PatchCtx.Provider>
          {line && (
            <div className="dlg-spice">
              <span>Ligne SPICE</span>
              <pre>{line.length > 600 ? line.slice(0, 600) + " …" : line}</pre>
            </div>
          )}
        </div>
        <div className="dlg-foot">
          <button className="btn" disabled={!changed} onClick={() => apply(false)}>
            Appliquer
          </button>
          <span className="spacer" />
          <button className="btn primary" onClick={() => apply(true)}>
            OK
          </button>
          <button className="btn" onClick={onClose}>
            Annuler
          </button>
        </div>
      </div>
    </div>
  );
}
