import { reportCrash } from "./crash";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import Detached from "./Detached";
import { PANEL_IDS, PanelId } from "./workspace";
import "./styles.css";

class Guard extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown, info: React.ErrorInfo) {
    reportCrash(err, info.componentStack ?? "");
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const pane = location.hash.replace(/^#\/?/, "") as PanelId;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Guard>{PANEL_IDS.includes(pane) ? <Detached pane={pane} /> : <App />}</Guard>
  </React.StrictMode>,
);
