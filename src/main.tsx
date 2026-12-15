import "./olderPhones";
import { loadLanguage } from "./i18n";
// Here and not in start.tsx, so the page has its colors from the first moment (no white flash in dark mode).
import "./styles.css";

// The language first: the rest of the app sets many of its texts as it loads.
// A board's public link on a Zomello Server (/p/<token>) is its own small page: no sign-in, nothing else loaded.
const publicToken = location.pathname.match(/^\/p\/([0-9a-f]{32})\/?$/)?.[1];
void loadLanguage().then(async () => {
  if (publicToken) (await import("./PublicBoard")).startPublicBoard(publicToken);
  else await import("./start");
});
