const BASE =

  (typeof process !== 'undefined' && process.env.EXPO_PUBLIC_BACKEND_URL) ||

  'http://localhost:8000';



let expire: (() => void) | undefined;

export function onExpiry(handler?: () => void) {
  expire = handler;
}

async function sessionFetch(url: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  headers.set('X-Colors-App', '1');
  const response = await fetch(url, { ...init, credentials: 'include', headers });
  if (response.status === 401 && !url.includes('/auth/')) expire?.();
  return response;
}

export async function nativeDeviceRequest(action: 'enroll' | 'unlock' | 'revoke', body = {}) {
  const response = await sessionFetch(BASE + '/api' + '/auth/device/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!response.ok) {
    if (response.status === 401 && action === 'unlock') return null;
    throw new Error('Operazione non riuscita. Accedi con la password master e riprova.');
  }
  return response.json();
}

export async function currentUser(): Promise<string | null> {
  const response = await sessionFetch(BASE + '/api' + '/auth/session');
  return response.ok ? (await response.json()).email : null;
}

export async function revokeSession() {
  const response = await sessionFetch(BASE + '/api' + '/auth/logout', { method: 'POST' });
  if (!response.ok) throw new Error('Disconnessione non riuscita');
}

async function parseError(res: Response, rawText: string, data: any): Promise<never> {
  if (res.status === 413) {
    throw new Error(
      'Allegato troppo grande per il server (limite upload). Riduci i file sotto ~18 MB totali.',
    );
  }
  const detail = data?.detail;
  let msg: string;
  if (typeof detail === 'string') msg = detail;
  else if (Array.isArray(detail)) {
    msg = detail
      .map((d: any) => {
        const loc = Array.isArray(d?.loc)
          ? d.loc.filter((x: any) => x !== 'body').join('.')
          : '';
        const m = d?.msg || JSON.stringify(d);
        if (loc && /required/i.test(String(m))) {
          return `Campo mancante: ${loc}`;
        }
        return loc ? `${loc}: ${m}` : m;
      })
      .join('; ');
  } else msg = data?.message || rawText?.slice(0, 200) || res.statusText || 'Errore';
  throw new Error(msg);
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await sessionFetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });

  const rawText = await res.text();
  let data: any = {};
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch {
    data = {};
  }

  if (!res.ok) {
    await parseError(res, rawText, data);
  }

  return data as T;
}

/** POST multipart (non impostare Content-Type: il browser aggiunge il boundary). */
async function reqForm<T>(path: string, form: FormData): Promise<T> {
  const res = await sessionFetch(`${BASE}${path}`, {
    method: 'POST',
    body: form,
  });
  const rawText = await res.text();
  let data: any = {};
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    await parseError(res, rawText, data);
  }
  return data as T;
}



export type Account = {

  id: string;

  type: 'google' | 'microsoft' | 'imap' | 'pec';

  label: string;

  address: string;

  color: string;

  pec_provider?: string | null;

  last_sync_at?: string | null;

  sync_state?: string;

  last_sync_error?: string | null;

  imap_host?: string | null;

  imap_port?: number | null;

  imap_user?: string | null;

  smtp_host?: string | null;

  smtp_port?: number | null;

  auth_method?: string | null;

};



export type MessageListItem = {

  id: string;

  account_id: string;

  subject: string;

  from: string;

  to: string[];

  date?: string;

  flags?: { seen?: boolean; flagged?: boolean; archived?: boolean };

  has_attachments?: boolean;

  is_pec?: boolean;

  snippet?: string;

  priority?: string | null;

  folder?: string;

};



export const api = {

  checkSetup: (email?: string) =>

    req<{ setup_done: boolean; email: string }>(

      `/api/auth/check_setup${email ? `?email=${encodeURIComponent(email)}` : ''}`,

    ),

  setup: (email: string, master_password: string) =>

    req<{ email: string }>('/api/auth/setup', {

      method: 'POST',

      body: JSON.stringify({ email, master_password }),

    }),

  login: (email: string, master_password: string) =>

    req<{ email: string }>('/api/auth/login', {

      method: 'POST',

      body: JSON.stringify({ email, master_password }),

    }),

  listAccounts: (email: string) =>

    req<Account[]>(

      `/api/accounts?email=${encodeURIComponent(email)}`,

    ),

  pecPresets: () => req<Record<string, unknown>>('/api/accounts/pec-presets'),

  addImapAccount: (body: Record<string, unknown>) =>

    req<Account>('/api/accounts/imap', { method: 'POST', body: JSON.stringify(body) }),

  updateImapAccount: (id: string, body: Record<string, unknown>) =>

    req<Account>(`/api/accounts/${id}`, { method: 'PUT', body: JSON.stringify(body) }),

  deleteAccount: (id: string, email: string) =>

    req(`/api/accounts/${id}?email=${encodeURIComponent(email)}`, {

      method: 'DELETE',

    }),

  testAccount: (id: string, email: string) =>

    req<{ ok: boolean; inbox_count?: number }>(

      `/api/accounts/${id}/test?email=${encodeURIComponent(email)}`,

      { method: 'POST' },

    ),

  oauthStatus: () =>
    req<{
      google: { configured: boolean; redirect_uri: string; client_id?: string };
      microsoft: { configured: boolean; redirect_uri: string; client_id?: string };
    }>('/api/accounts/oauth/status'),

  oauthStart: (provider: 'google' | 'microsoft', email: string) =>

    req<{ authorize_url: string; state: string; provider: string }>(

      `/api/accounts/oauth/${provider}/start`,

      {

        method: 'POST',

        body: JSON.stringify({ email }),

      },

    ),

  oauthComplete: (

    provider: 'google' | 'microsoft',

    body: { email: string; code: string; state: string },

  ) =>

    req<Account>(`/api/accounts/oauth/${provider}/complete`, {

      method: 'POST',

      body: JSON.stringify(body),

    }),

  listMessages: (params: {

    email: string;

    account?: string;

    q?: string;

    unread?: boolean;

    pec?: boolean;

    folder?: string;

  }) => {

    const sp = new URLSearchParams({

      email: params.email,

    });

    if (params.account) sp.set('account', params.account);

    if (params.q) sp.set('q', params.q);

    if (params.unread) sp.set('unread', 'true');

    if (params.pec) sp.set('pec', 'true');

    if (params.folder) sp.set('folder', params.folder);

    return req<{ items: MessageListItem[]; total: number }>(`/api/messages?${sp}`);

  },

  getMessage: (id: string, email: string) =>
    req<any>(
      `/api/messages/${id}?email=${encodeURIComponent(email)}`,
    ),

  attachmentDownloadUrl: (
    id: string,
    index: number,
    email: string,
    filename?: string,
  ) => {
    const sp = new URLSearchParams({
      email,
    });
    if (filename) sp.set('filename', filename);
    return `${BASE}/api/messages/${id}/attachments/${index}?${sp.toString()}`;
  },

  trashMessage: (id: string, email: string) =>

    req<{ ok: boolean; folder: string }>(`/api/messages/${id}/trash`, {

      method: 'POST',

      body: JSON.stringify({ email }),

    }),

  restoreMessage: (id: string, email: string) =>

    req<{ ok: boolean; folder: string }>(`/api/messages/${id}/restore`, {

      method: 'POST',

      body: JSON.stringify({ email }),

    }),

  deleteMessage: (id: string, email: string) =>

    req<{ ok: boolean }>(

      `/api/messages/${id}?email=${encodeURIComponent(email)}`,

      { method: 'DELETE' },

    ),

  sendMessage: (body: Record<string, unknown>) =>
    req<any>('/api/messages/send', { method: 'POST', body: JSON.stringify(body) }),

  /** Invio con allegati binari (evita base64 JSON che può truncare i file). */
  sendMessageForm: (form: FormData) => reqForm<any>('/api/messages/send-form', form),

  syncRun: (email: string) =>

    req(

      `/api/sync/run?email=${encodeURIComponent(email)}`,

      { method: 'POST' },

    ),

  listRules: (email: string) =>

    req<any[]>(

      `/api/rules?email=${encodeURIComponent(email)}`,

    ),

  createRule: (body: Record<string, unknown>) =>

    req('/api/rules', { method: 'POST', body: JSON.stringify(body) }),

};


