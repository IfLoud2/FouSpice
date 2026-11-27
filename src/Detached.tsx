import { useEffect } from "react";
import { redock, sendCmd, startSync } from "./sync";
import { goExtremum, goLevel } from "./cursor";
import { PANE_RENDER } from "./components/Workspace";
import { PANEL_TITLES, PanelId } from "./workspace";

export default function Detached({ pane }: { pane: PanelId }) {
  useEffect(() => {
    startSync();
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === "F9") {
        e.preventDefault();
        sendCmd("run");
        return;
      }
      if (ctrl && (k === "l" || k === "m")) {
        e.preventDefault();
        if (k === "l") goLevel(!e.shiftKey);
        else goExtremum(!e.shiftKey);
        return;
      }
      if (ctrl && k === "i") {
        e.preventDefault();
        sendCmd("open:interp");
        return;
      }
      if (ctrl && k === "j") {
        e.preventDefault();
        sendCmd("open:journal");
        return;
      }
      if ((e.target as HTMLElement)?.closest("input,select,textarea")) return;
      if (ctrl && k === "z" && !e.shiftKey) {
        e.preventDefault();
        sendCmd("undo");
      } else if (ctrl && (k === "y" || (k === "z" && e.shiftKey))) {
        e.preventDefault();
        sendCmd("redo");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className={`detached dpane-${pane}`}>
      <div className="pane-bar">
        <span>{PANEL_TITLES[pane]}</span>
        <span className="spacer" />
        <button className="ghost" onClick={() => redock()} title="Remettre dans la fenêtre principale">
          ⇲ Rattacher
        </button>
      </div>
      <div className="detached-body">{PANE_RENDER[pane]()}</div>
    </div>
  );
}
