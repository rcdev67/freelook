// Konten von einem Rechner auf den anderen mitnehmen: Die Exportdatei enthält
// die Konten samt Kennwörtern und die lokalen Daten (Einstellungen, Signaturen,
// Regeln, Kontakte, Termine, Aufgaben). Weil Kennwörter darin stehen, ist sie
// mit einem Kennwort verschlüsselt, das der Nutzer beim Export vergibt.

import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { t } from './i18n';

const FORMAT = 'freelook-konten';
/** Aufwand der Schlüsselableitung (scrypt). Hoch genug, dass Durchprobieren von Kennwörtern teuer ist. */
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

export const MIN_PASSWORD = 8;

interface Envelope {
  format: string;
  version: number;
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

/** Verschlüsselt den Inhalt mit AES-256-GCM; der Schlüssel entsteht aus dem Kennwort. */
export function seal(content: unknown, password: string): string {
  if (password.length < MIN_PASSWORD) throw new Error(t('Das Kennwort für die Exportdatei braucht mindestens {count} Zeichen.', { count: MIN_PASSWORD }));
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32, SCRYPT), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(content), 'utf8'), cipher.final()]);
  const envelope: Envelope = {
    format: FORMAT,
    version: 1,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
  return JSON.stringify(envelope);
}

/** Öffnet eine Exportdatei. Ein falsches Kennwort und eine veränderte Datei fallen beide an der Prüfsumme auf. */
export function unseal<T>(file: string, password: string): T {
  let envelope: Envelope;
  try {
    envelope = JSON.parse(file) as Envelope;
  } catch {
    throw new Error(t('Das ist keine Exportdatei von FreeLook.'));
  }
  if (!envelope || envelope.format !== FORMAT) throw new Error(t('Das ist keine Exportdatei von FreeLook.'));
  if (envelope.version !== 1) throw new Error(t('Diese Exportdatei stammt von einer neueren Fassung von FreeLook. Bitte FreeLook zuerst aktualisieren.'));
  try {
    const decipher = createDecipheriv('aes-256-gcm', scryptSync(password, Buffer.from(envelope.salt, 'base64'), 32, SCRYPT), Buffer.from(envelope.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]);
    return JSON.parse(plain.toString('utf8')) as T;
  } catch {
    throw new Error(t('Das Kennwort passt nicht zu dieser Exportdatei.'));
  }
}

/** Ein Konto, wie es in der Exportdatei steht: mit dem Kennwort im Klartext, geschützt durch die Verschlüsselung der Datei. */
export interface ExportedAccount {
  id: string;
  email: string;
  password: string | null;
  [key: string]: unknown;
}

export interface Bundle {
  created: string;
  app: string;
  accounts: ExportedAccount[];
  /** Der Datenspeicher der App: Einstellungen, Signaturen, Regeln, Kontakte, Termine, Aufgaben. */
  data: Record<string, unknown>;
}

/**
 * Was nicht mit auf den anderen Rechner darf: Zum späteren Senden vorgemerkte
 * Nachrichten würden sonst von beiden Rechnern verschickt, und der Stand der
 * Regeln gehört zu dem Rechner, der sie zuletzt angewendet hat.
 */
const LOCAL_ONLY = ['outbox', 'rulesSeen'];

export function exportableData(data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([key]) => !LOCAL_ONLY.includes(key)));
}

export interface MergeResult {
  add: ExportedAccount[];
  /** Adressen der Konten, die es hier schon gibt und die deshalb unverändert bleiben. */
  skipped: string[];
  data: Record<string, unknown>;
  /** Wurden die lokalen Daten vollständig aus der Exportdatei übernommen? */
  dataReplaced: boolean;
}

/**
 * Legt fest, was ein Import anlegt. Auf einem frischen FreeLook wird alles
 * übernommen. Gibt es schon Konten, kommen nur die fehlenden dazu, samt ihrer
 * Signaturen und Regeln; was hier schon eingerichtet ist, bleibt, wie es ist.
 */
export function mergeBundle(existing: { id: string; email: string }[], localData: Record<string, unknown>, bundle: Bundle): MergeResult {
  const known = (a: ExportedAccount) => existing.some((e) => e.id === a.id || e.email.toLowerCase() === String(a.email).toLowerCase());
  const add = bundle.accounts.filter((a) => !known(a));
  const skipped = bundle.accounts.filter(known).map((a) => a.email);
  const imported = exportableData(bundle.data || {});
  if (!existing.length) {
    const kept = Object.fromEntries(Object.entries(localData).filter(([key]) => LOCAL_ONLY.includes(key)));
    return { add, skipped, data: { ...imported, ...kept }, dataReplaced: true };
  }
  const ids = new Set(add.map((a) => a.id));
  const data = { ...localData };
  const settings = (data.settings || {}) as { signatures?: Record<string, unknown> };
  const foreign = ((imported.settings || {}) as { signatures?: Record<string, unknown> }).signatures || {};
  const signatures = { ...(settings.signatures || {}) };
  for (const id of ids) if (foreign[id]) signatures[id] = foreign[id];
  if (Object.keys(signatures).length) data.settings = { ...settings, signatures };
  const rules = Array.isArray(data.rules) ? (data.rules as { id: string }[]) : [];
  const newRules = (Array.isArray(imported.rules) ? (imported.rules as { id: string; accountId: string }[]) : [])
    .filter((r) => ids.has(r.accountId) && !rules.some((own) => own.id === r.id));
  if (newRules.length) data.rules = [...rules, ...newRules];
  return { add, skipped, data, dataReplaced: false };
}
