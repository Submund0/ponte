import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import PayPage from "./PayPage";
import "./index.css";

// O site da provedora fica em /site (carregado à parte, não pesa no app).
const Site = lazy(() => import("./Site"));

// Link de pagamento para o cliente: /?pagar=ID
const pagar = new URLSearchParams(location.search).get("pagar");
const site = location.pathname.replace(/\/+$/, "") === "/site";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {site ? <Suspense fallback={null}><Site /></Suspense> : pagar ? <PayPage id={pagar} /> : <App />}
  </StrictMode>,
);
