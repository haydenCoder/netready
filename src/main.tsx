import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener(
    "load",
    () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        const message = document.createElement("p");
        message.textContent =
          "Offline caching could not be prepared. Use a backup and keep the page online.";
        document.body.append(message);
      });
    },
    { once: true },
  );
}
