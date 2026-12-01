import { t } from '../i18n';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from '../icons';

export function Modal(props: { title: string; width?: number; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        props.onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" style={{ width: props.width || 440 }} role="dialog" aria-label={props.title}>
        <div className="modal-title">
          <span>{props.title}</span>
          <button className="icon-button" onClick={props.onClose} title={t('Schließen')}><Icon name="close" size={14} /></button>
        </div>
        <div className="modal-body">{props.children}</div>
        {props.footer && <div className="modal-footer">{props.footer}</div>}
      </div>
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  /** Ein Farbfeld statt eines Symbols, etwa für Kategorien. */
  color?: string;
  disabled?: boolean;
  separator?: boolean;
  onClick?: () => void;
}

export function ContextMenu(props: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: props.x, y: props.y });

  // Das Menü darf nicht über den Fensterrand hinausragen.
  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return;
    setPos({
      x: Math.max(4, Math.min(props.x, window.innerWidth - box.width - 4)),
      y: Math.max(4, Math.min(props.y, window.innerHeight - box.height - 4)),
    });
  }, [props.x, props.y]);

  useEffect(() => {
    const close = () => props.onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  });

  return (
    <div className="context-menu" ref={ref} style={{ left: pos.x, top: pos.y }} onMouseDown={(e) => e.stopPropagation()}>
      {props.items.map((item, i) =>
        item.separator ? (
          <div className="menu-separator" key={i} />
        ) : (
          <button
            key={i}
            disabled={item.disabled}
            onClick={() => {
              props.onClose();
              item.onClick?.();
            }}
          >
            <span className="menu-icon">
              {item.color ? <span className="menu-color" style={{ background: item.color }} /> : item.icon && <Icon name={item.icon} size={15} />}
            </span>
            {item.label}
          </button>
        ),
      )}
    </div>
  );
}

export function PromptDialog(props: { title: string; label: string; initial?: string; confirm: string; onSubmit: (value: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(props.initial || '');
  const submit = () => {
    if (value.trim()) props.onSubmit(value.trim());
  };
  return (
    <Modal
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          <button className="button is-primary" onClick={submit} disabled={!value.trim()}>{props.confirm}</button>
          <button className="button" onClick={props.onClose}>{t('Abbrechen')}</button>
        </>
      }
    >
      <label className="field">
        <span>{props.label}</span>
        <input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
    </Modal>
  );
}

export function ConfirmDialog(props: { title: string; text: string; confirm: string; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal
      title={props.title}
      onClose={props.onClose}
      footer={
        <>
          <button className="button is-primary" autoFocus onClick={props.onConfirm}>{props.confirm}</button>
          <button className="button" onClick={props.onClose}>{t('Abbrechen')}</button>
        </>
      }
    >
      <p className="modal-text">{props.text}</p>
    </Modal>
  );
}
