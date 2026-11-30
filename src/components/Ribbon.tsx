import { Icon, type IconName } from '../icons';

export interface RibbonButton {
  id: string;
  label: string;
  icon: IconName;
  large?: boolean;
  disabled?: boolean;
  active?: boolean;
  /** Farbe des Symbols, etwa Rot fuer Loeschen. */
  tone?: 'red' | 'blue' | 'green' | 'orange';
  title?: string;
  onClick?: () => void;
}

export interface RibbonGroup {
  label: string;
  buttons: RibbonButton[];
}

export interface RibbonTab {
  id: string;
  label: string;
}

function Button({ button }: { button: RibbonButton }) {
  return (
    <button
      className={`rb ${button.large ? 'rb-large' : 'rb-small'}${button.active ? ' is-active' : ''}`}
      disabled={button.disabled || !button.onClick}
      title={button.title || button.label.replace('\n', ' ')}
      onClick={button.onClick}
    >
      <Icon name={button.icon} size={button.large ? 30 : 16} className={button.tone ? `tone-${button.tone}` : undefined} />
      <span>{button.label}</span>
    </button>
  );
}

/** Kleine Schaltflaechen stehen wie im klassischen Menueband zu dritt uebereinander. */
function columns(buttons: RibbonButton[]): (RibbonButton | RibbonButton[])[] {
  const result: (RibbonButton | RibbonButton[])[] = [];
  let stack: RibbonButton[] = [];
  const flush = () => {
    if (stack.length) result.push(stack);
    stack = [];
  };
  for (const button of buttons) {
    if (button.large) {
      flush();
      result.push(button);
    } else {
      stack.push(button);
      if (stack.length === 3) flush();
    }
  }
  flush();
  return result;
}

export function Ribbon(props: {
  tabs: RibbonTab[];
  tab: string;
  onTab: (id: string) => void;
  groups: RibbonGroup[];
}) {
  return (
    <div className="ribbon-area">
      <div className="ribbon-tabs" role="tablist">
        {props.tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            className={`ribbon-tab${t.id === 'file' ? ' is-file' : ''}${t.id === props.tab ? ' is-current' : ''}`}
            onClick={() => props.onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="ribbon">
        {props.groups.map((group) => (
          <div className="ribbon-group" key={group.label}>
            <div className="ribbon-group-body">
              {columns(group.buttons).map((entry, i) =>
                Array.isArray(entry) ? (
                  <div className="rb-stack" key={i}>
                    {entry.map((b) => <Button key={b.id} button={b} />)}
                  </div>
                ) : (
                  <Button key={entry.id} button={entry} />
                ),
              )}
            </div>
            <div className="ribbon-group-label">{group.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
