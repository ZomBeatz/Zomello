import { resetDemo } from "../demo";
import { tr } from "../i18n";
import { useIsPhone } from "../mobile";

/** The online demo: says where changes go, with a way to start over and a link to the real app. */
export function DemoBanner() {
  // On a phone the long line took four rows of the screen.
  const phone = useIsPhone();
  return (
    <div className="secure-banner demo-banner">
      <span className="grow">
        {phone ? (
          tr("Demo: changes stay in this browser.")
        ) : (
          <>
            <b>{tr("Live demo.")}</b>{" "}{tr("Try anything. Changes are only saved in this browser.")}
          </>
        )}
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
