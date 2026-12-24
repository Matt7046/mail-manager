// Erase credential-bearing data written by earlier builds. Never restore a secret from web storage.
export function cleanOldSession() {
  if (typeof window === 'undefined') return;
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      const area = window[name];
      area.removeItem('mm_vault_session');
      const pending = area.getItem('mm_oauth_pending');
      if (pending && pending.includes('master_password')) area.removeItem('mm_oauth_pending');
    } catch { /* storage disabled */ }
  }
}
