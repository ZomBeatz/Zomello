import { SHORTCUTS } from "../shortcuts";
import { tr } from "../i18n";

/** Every keyboard shortcut, by group (Settings and Help). */
export function ShortcutList() {
  return (
    <div className="shortcut-groups">
      {SHORTCUTS.map((g) => (
        <div key={g.group}>
          <h4>{g.group}</h4>
          <dl>
            {g.items.map(([k, v]) => (
              <div key={k}>
                <dt>
                  {k.split(/\s{2}\S+\s{2}/).map((combo, i) => (
                    <span key={i}>
                      {i > 0 && <span className="muted">{" "}{tr("or")}{" "}</span>}
                      {combo.split(" ").map((part, j) => (
                        <kbd key={j}>{part}</kbd>
                      ))}
                    </span>
                  ))}
                </dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}
