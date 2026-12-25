import { pendingProvider } from './vaultSession';
/**
 * If Google/Microsoft redirected to `/` or `/login` with ?code=&state=
 * (wrong Authorized redirect URI), forward to the real callback route.
 */
export function oauthCallbackPathFromQuery(): string | null {
  if (typeof window === 'undefined') return null;
  const sp = new URLSearchParams(window.location.search);
  const code = sp.get('code');
  const state = sp.get('state');
  if (!code || !state) return null;

  const provider = pendingProvider();
  if (!provider) return null;
  return `/oauth/${provider}/callback${window.location.search}`;
}
