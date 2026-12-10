import ReactDOM from "react-dom/client";
import { GTProvider } from "gt-react";
import "@fontsource-variable/inter";
import "./index.css";

import { CouncilBase } from "./council/CouncilBase";
import { initializeI18n } from "./i18n/initializeI18n";
import { resolveWebLocaleSelection } from "./i18n/locales";

initializeI18n();
const locale = resolveWebLocaleSelection("system", navigator.languages).catalogLocale;
export const startup = ReactDOM.createRoot(document.getElementById("root")!).render(
  <GTProvider locale={locale}>
    <CouncilBase />
  </GTProvider>,
);
