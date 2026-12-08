import { loadLanguage } from "./i18n";
// Here and not in start.tsx, so the page has its colors from the first moment (no white flash in dark mode).
import "./styles.css";

// The language first: the rest of the app sets many of its texts as it loads.
void loadLanguage().then(() => import("./start"));
