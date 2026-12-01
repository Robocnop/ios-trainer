import { CONFIG } from '../config';

const TOKEN_KEY = 'ios-trainer:discord';
const STATE_KEY = 'ios-trainer:oauth-state';

interface StoredToken {
  token: string;
  expiresAt: number;
}

function read<T>(store: Storage | undefined, key: string): T | null {
  try {
    const raw = store?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(store: Storage | undefined, key: string, value: unknown): void {
  try {
    if (value === null) store?.removeItem(key);
    else store?.setItem(key, JSON.stringify(value));
  } catch {
    /* stockage indisponible : la session ne survivra pas au rechargement */
  }
}

const local = () => (typeof localStorage === 'undefined' ? undefined : localStorage);
const session = () => (typeof sessionStorage === 'undefined' ? undefined : sessionStorage);

export const redirectUri = (): string => location.origin + location.pathname;

/** Récupère le jeton renvoyé par Discord dans le fragment d'URL, après vérification du paramètre state. */
export function consumeRedirect(): 'ok' | 'denied' | null {
  const params = new URLSearchParams(location.hash.slice(1));
  if (!params.has('access_token') && !params.has('error')) return null;
  history.replaceState(null, '', location.pathname + location.search);
  const expected = read<string>(session(), STATE_KEY);
  write(session(), STATE_KEY, null);
  const token = params.get('access_token');
  if (!token || !expected || params.get('state') !== expected) return 'denied';
  const expiresIn = Number(params.get('expires_in') ?? 0) || 7 * 24 * 3600;
  write(local(), TOKEN_KEY, { token, expiresAt: Date.now() + expiresIn * 1000 } satisfies StoredToken);
  return 'ok';
}

export function loginUrl(): string {
  const state = crypto.getRandomValues(new Uint32Array(4)).join('-');
  write(session(), STATE_KEY, state);
  const q = new URLSearchParams({
    client_id: CONFIG.discordClientId,
    response_type: 'token',
    redirect_uri: redirectUri(),
    scope: 'identify',
    state,
    prompt: 'none',
  });
  return `https://discord.com/oauth2/authorize?${q}`;
}

export function currentToken(): string | null {
  const t = read<StoredToken>(local(), TOKEN_KEY);
  if (!t || t.expiresAt <= Date.now()) return null;
  return t.token;
}

export function logout(): void {
  write(local(), TOKEN_KEY, null);
}
