import { loadLanguage } from "./i18n";

// The language first: the rest of the app sets many of its texts as it loads.
void loadLanguage().then(() => import("./start"));
