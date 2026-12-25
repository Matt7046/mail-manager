// Only the provider hint for redirects to /login lives in this tab.
// The API owns the OAuth state and resolves the user from the session cookie.
const hint = 'mm_redirect_provider_v2';

export function clearPending() {
  if (typeof window === 'undefined') return;
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      window[name].removeItem('mm_oauth_pending');
      window[name].removeItem(hint);
    } catch { /* storage disabled */ }
  }
}

export function startPending(provider: 'google' | 'microsoft') {
  clearPending();
  try {
    window.sessionStorage.setItem(hint, JSON.stringify({ provider, until: Date.now() + 900000 }));
  } catch { /* explicit callback routes need no browser storage */ }
}

export function pendingProvider(): 'google' | 'microsoft' | null {
  if (typeof window === 'undefined') return null;
  try {
    const row = JSON.parse(window.sessionStorage.getItem(hint) || 'null');
    const now = Date.now();
    if (row && Number.isFinite(row.until) && row.until > now && row.until <= now + 900000 &&
        (row.provider === 'google' || row.provider === 'microsoft')) return row.provider;
  } catch { /* invalid or unavailable */ }
  clearPending();
  return null;
}

export function cleanOldSession() {
  if (typeof window === 'undefined') return;
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      for (const key of ['mm_vault_session', 'mm_oauth_pending', 'mm_email']) {
        window[name].removeItem(key);
      }
    } catch { /* storage disabled */ }
  }
  pendingProvider();
}
