import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import Detached from "./Detached";
import { PANEL_IDS, PanelId } from "./workspace";
import "./styles.css";

const pane = location.hash.replace(/^#\/?/, "") as PanelId;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>{PANEL_IDS.includes(pane) ? <Detached pane={pane} /> : <App />}</React.StrictMode>,
);
