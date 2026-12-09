/** Server address handling. No platform APIs: parsed by hand, not with `URL`. */

export type UrlCheck = { ok: true; baseUrl: string } | { ok: false; message: string };

const SCHEME = /^([a-z][a-z0-9+.-]*):\/\//i;
/** A DNS name (letters, digits, dots, hyphens) or a bracketed IPv6 literal, then an optional port. */
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.?|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i;

/**
 * Normalize what a person typed into a base URL with no trailing slash.
 *
 * HTTPS only (D4): the API key is a bearer token for a shell-capable agent,
 * and Android blocks cleartext by default anyway. A bare host gets `https://`.
 * `tailscale serve` gives a Hermes gateway an HTTPS address with a valid cert.
 */
export function normalizeBaseUrl(input: string): UrlCheck {
  let value = input.trim();
  if (value === '') return { ok: false, message: 'Enter the address of your Hermes gateway.' };
  const scheme = SCHEME.exec(value);
  const protocol = (scheme?.[1] ?? 'https').toLowerCase();
  if (protocol === 'http') {
    return {
      ok: false,
      message: 'Pocketgate needs an https:// address so your key is encrypted. On your gateway, run: tailscale serve 8642',
    };
  }
  if (protocol !== 'https') return { ok: false, message: 'Use an https:// address.' };
  if (!scheme) value = `https://${value}`;
  value = value.replace(/\/+$/, '');
  // A pasted OpenAI-style base URL ends in /v1; the app adds its own paths.
  value = value.replace(/\/v1$/i, '');
  const rest = value.replace(SCHEME, '');
  const slash = rest.indexOf('/');
  const host = slash === -1 ? rest : rest.slice(0, slash);
  const path = slash === -1 ? '' : rest.slice(slash);
  if (host === '' || /\s/.test(host)) return { ok: false, message: 'That address has no host name.' };
  if (/@/.test(host)) return { ok: false, message: 'Put the API key in the key field, not in the address.' };
  // Only characters every URL parser agrees on: a backslash, `?`, `#` or an
  // escape in the host can make iOS, Android and the person read different hosts.
  if (!HOST.test(host)) return { ok: false, message: 'That address has characters a web address cannot have.' };
  if (/[?#\\\s]/.test(path)) return { ok: false, message: 'Use the gateway address only, without ? or # parts.' };
  value = `https://${host.toLowerCase()}${path}`;
  return { ok: true, baseUrl: value };
}
