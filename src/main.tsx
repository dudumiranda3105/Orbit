import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { installErrorLog } from "./lib/services/errorLog";
import "./styles/base.css";

installErrorLog();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
