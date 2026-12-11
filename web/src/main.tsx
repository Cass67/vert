import { createRoot } from "react-dom/client";
import { App } from "./App";
import { SettingsApp } from "./components/Settings";
import "xterm/css/xterm.css";
import "./styles.css";

// The settings window loads the same bundle with ?settings=1 and renders only
// the preferences UI. No StrictMode: its double-mount in dev would spawn
// every PTY twice.
const isSettings = new URLSearchParams(window.location.search).has("settings");
createRoot(document.getElementById("root")!).render(
  isSettings ? <SettingsApp /> : <App />,
);
