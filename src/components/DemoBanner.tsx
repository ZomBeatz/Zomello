import { resetDemo } from "../demo";
import { tr } from "../i18n";

/** The online demo: says where changes go, with a way to start over and a link to the real app. */
export function DemoBanner() {
  return (
    <div className="secure-banner demo-banner">
      <span className="grow">
        <b>{tr("Live demo.")}</b>{" "}{tr("Try anything. Changes are only saved in this browser.")}
      </span>
      <button className="btn sm" onClick={resetDemo}>
        {tr("Reset demo")}
      </button>
      <a className="btn sm primary" href="https://github.com/ZomBeatz/Zomello/releases/latest" target="_blank" rel="noreferrer">
        {tr("Get Zomello")}
      </a>
    </div>
  );
}
