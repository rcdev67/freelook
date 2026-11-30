// Ermittelt aus einer E-Mail-Adresse, wie ihr Server zu erreichen ist, damit
// der Nutzer nur Adresse und Kennwort eingeben muss.
//
// Gefragt wird in dieser Reihenfolge, das Verlässlichste zuerst:
//   1. der Anbieter selbst (JMAP unter .well-known, Autoconfig-Datei der Domain)
//   2. das öffentliche Verzeichnis von Thunderbird (ISPDB), auch für den
//      Betreiber hinter dem MX-Eintrag, wenn die Domain bei einem Anbieter liegt
//   3. SRV-Einträge im DNS
//   4. die üblichen Namen (imap.domain, mail.domain), sofern dort jemand antwortet
//
// Übertragen wird dabei nur die Domain, nie die Adresse oder das Kennwort.

import { promises as dns } from 'node:dns';
import * as net from 'node:net';
import type { Discovery, ServerEndpoint } from '../src/backend/types';
import { t } from './i18n';

const TIMEOUT = 5000;

interface Found {
  imap?: ServerEndpoint;
  smtp?: ServerEndpoint;
  username?: string;
  provider?: string;
}

async function fetchText(url: string): Promise<{ status: number; text: string; type: string; auth: boolean } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT), headers: { Accept: 'application/json, text/xml, */*' } });
    return {
      status: res.status,
      text: res.status === 200 ? (await res.text()).slice(0, 200_000) : '',
      type: res.headers.get('content-type') || '',
      auth: res.headers.has('www-authenticate'),
    };
  } catch {
    return null;
  }
}

const security = (socketType: string | undefined): ServerEndpoint['security'] =>
  /starttls/i.test(socketType || '') ? 'starttls' : /ssl|tls/i.test(socketType || '') ? 'tls' : 'none';

/** Liest eine Autoconfig-Datei im Format von Thunderbird (config-v1.1.xml). */
export function parseAutoconfig(xml: string): Found | null {
  const server = (kind: 'incoming' | 'outgoing', type: string) =>
    xml.match(new RegExp(`<${kind}Server[^>]*type="${type}"[^>]*>([\\s\\S]*?)</${kind}Server>`, 'i'))?.[1];
  const field = (block: string, name: string) => block.match(new RegExp(`<${name}>([^<]*)</${name}>`, 'i'))?.[1].trim();
  const endpoint = (block: string | undefined): ServerEndpoint | undefined => {
    if (!block) return undefined;
    const host = field(block, 'hostname');
    const port = Number(field(block, 'port'));
    return host && port ? { host, port, security: security(field(block, 'socketType')) } : undefined;
  };
  const incoming = server('incoming', 'imap');
  const imap = endpoint(incoming);
  if (!imap) return null;
  return {
    imap,
    smtp: endpoint(server('outgoing', 'smtp')),
    username: incoming ? field(incoming, 'username') : undefined,
    provider: xml.match(/<displayName>([^<]*)<\/displayName>/i)?.[1].trim(),
  };
}

async function autoconfig(url: string): Promise<Found | null> {
  const res = await fetchText(url);
  return res && res.status === 200 && res.text.includes('<clientConfig') ? parseAutoconfig(res.text) : null;
}

/** Antwortet unter dieser Adresse ein JMAP-Server? Er verlangt eine Anmeldung oder liefert die Sitzung als JSON. */
async function jmapAt(base: string): Promise<string | null> {
  const res = await fetchText(`${base}/.well-known/jmap`);
  if (!res) return null;
  if (res.status === 401 && res.auth) return base;
  if (res.status === 200 && res.type.includes('json') && res.text.includes('"apiUrl"')) return base;
  return null;
}

async function srv(name: string): Promise<{ host: string; port: number } | null> {
  try {
    const records = await dns.resolveSrv(name);
    const best = records.filter((r) => r.name && r.name !== '.').sort((a, b) => a.priority - b.priority)[0];
    return best ? { host: best.name, port: best.port } : null;
  } catch {
    return null;
  }
}

/** Die Domain des Betreibers hinter dem MX-Eintrag, etwa „google.com“ für eine eigene Domain bei Google. */
async function mxDomain(domain: string): Promise<string | null> {
  try {
    const records = await dns.resolveMx(domain);
    const host = records.sort((a, b) => a.priority - b.priority)[0]?.exchange.toLowerCase().replace(/\.$/, '');
    if (!host) return null;
    const labels = host.split('.');
    // Bei Endungen wie co.uk gehören drei Teile zur Domain.
    const take = labels.length > 2 && /^(co|com|net|org|ac)$/.test(labels[labels.length - 2]) ? 3 : 2;
    return labels.slice(-take).join('.');
  } catch {
    return null;
  }
}

function reachable(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 3000 });
    const done = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

async function firstReachable(candidates: ServerEndpoint[]): Promise<ServerEndpoint | undefined> {
  const results = await Promise.all(candidates.map((c) => reachable(c.host, c.port)));
  return candidates[results.indexOf(true)];
}

/** Hinweise zu Anbietern, bei denen die Anmeldung mit dem normalen Kennwort nicht klappt. */
function hintFor(domains: string[]): string | null {
  const any = (pattern: RegExp) => domains.some((d) => pattern.test(d));
  if (any(/(^|\.)(gmail|googlemail|google)\.com$/)) {
    return t('Google verlangt für Mail-Programme ein App-Passwort; das normale Kennwort funktioniert nicht. Es lässt sich im Google-Konto unter „Sicherheit“ anlegen, sobald die Bestätigung in zwei Schritten eingeschaltet ist.');
  }
  if (any(/(^|\.)(outlook|hotmail|live|msn|office365)\.(com|de)$/) || any(/outlook\.com$/)) {
    return t('Microsoft lässt die Anmeldung mit Kennwort über IMAP nicht mehr zu. Konten bei Outlook.com und Microsoft 365 kann FreeLook deshalb noch nicht einbinden.');
  }
  if (any(/(^|\.)(icloud|me|mac)\.com$/)) {
    return t('Apple verlangt ein anwendungsspezifisches Passwort. Es lässt sich unter account.apple.com im Bereich „Anmeldung und Sicherheit“ anlegen.');
  }
  if (any(/(^|\.)(yahoo|ymail|yahoodns)\.[a-z.]+$/)) {
    return t('Yahoo verlangt für Mail-Programme ein App-Passwort. Es lässt sich in den Einstellungen zur Kontosicherheit erzeugen.');
  }
  if (any(/(^|\.)(gmx|web)\.(de|net|at|ch|com)$/)) {
    return t('Bei GMX und WEB.DE muss der Abruf über IMAP erst eingeschaltet werden: im Postfach unter Einstellungen → POP3/IMAP Abruf.');
  }
  if (any(/(^|\.)(t-online|magenta)\.de$/)) {
    return t('Die Telekom verlangt ein eigenes „Passwort für E-Mail-Programme“. Es wird im Kundencenter unter den E-Mail-Einstellungen festgelegt.');
  }
  return null;
}

export async function discover(email: string): Promise<Discovery> {
  const domain = email.trim().toLowerCase().split('@')[1] || '';
  const local = email.trim().split('@')[0] || '';
  const empty: Discovery = { domain, jmapUrl: null, imap: null, smtp: null, usernames: [email.trim()], provider: null, source: 'none', hint: null };
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) return empty;

  const [mx, jmapSrv] = await Promise.all([mxDomain(domain), srv(`_jmap._tcp.${domain}`)]);

  const [jmapHits, own, wellKnown, directory, mxDirectory, imapsSrv, imapSrv, submissionsSrv, submissionSrv] = await Promise.all([
    Promise.all([
      jmapSrv ? jmapAt(`https://${jmapSrv.host}${jmapSrv.port === 443 ? '' : ':' + jmapSrv.port}`) : null,
      jmapAt(`https://${domain}`),
      jmapAt(`https://mail.${domain}`),
    ]),
    autoconfig(`https://autoconfig.${domain}/mail/config-v1.1.xml`),
    autoconfig(`https://${domain}/.well-known/autoconfig/mail/config-v1.1.xml`),
    autoconfig(`https://autoconfig.thunderbird.net/v1.1/${domain}`),
    mx && mx !== domain ? autoconfig(`https://autoconfig.thunderbird.net/v1.1/${mx}`) : null,
    srv(`_imaps._tcp.${domain}`),
    srv(`_imap._tcp.${domain}`),
    srv(`_submissions._tcp.${domain}`),
    srv(`_submission._tcp.${domain}`),
  ]);

  let found: Found | null = own || wellKnown;
  let source: Discovery['source'] = found ? 'provider' : 'none';
  if (!found && (directory || mxDirectory)) {
    found = directory || mxDirectory;
    source = 'directory';
  }
  if (!found && (imapsSrv || imapSrv)) {
    found = {
      imap: imapsSrv ? { ...imapsSrv, security: 'tls' } : { ...imapSrv!, security: 'starttls' },
      smtp: submissionsSrv ? { ...submissionsSrv, security: 'tls' } : submissionSrv ? { ...submissionSrv, security: 'starttls' } : undefined,
    };
    source = 'dns';
  }
  if (!found) {
    const imap = await firstReachable([
      { host: `imap.${domain}`, port: 993, security: 'tls' },
      { host: `mail.${domain}`, port: 993, security: 'tls' },
      { host: domain, port: 993, security: 'tls' },
    ]);
    if (imap) {
      found = { imap };
      source = 'guess';
    }
  }
  // Der Versand fehlt häufiger als der Empfang; dann dieselben üblichen Namen durchprobieren.
  if (found && !found.smtp) {
    const hosts = [...new Set([`smtp.${domain}`, found.imap!.host, `mail.${domain}`])];
    found.smtp = await firstReachable(
      hosts.flatMap((host): ServerEndpoint[] => [
        { host, port: 465, security: 'tls' },
        { host, port: 587, security: 'starttls' },
      ]),
    );
  }

  const full = email.trim();
  const preferred = found?.username?.includes('%EMAILLOCALPART%') ? local : full;
  return {
    domain,
    jmapUrl: jmapHits.find((hit) => !!hit) || null,
    imap: found?.imap || null,
    smtp: found?.smtp || null,
    usernames: preferred === local ? [local, full] : [full, local],
    provider: found?.provider || null,
    source,
    hint: hintFor([domain, mx || '', found?.imap?.host || '']),
  };
}
