/**
 * Recognizes Tailscale addresses, so the connection check can name the usual
 * tailnet causes (Tailscale switched off on this device, a different tailnet,
 * or a 100.x address whose certificate cannot match) instead of a generic one.
 *
 * Tailscale facts: MagicDNS names end in `.ts.net`; node addresses come from
 * 100.64.0.0/10 and fd7a:115c:a1e0::/48; `tailscale serve` certificates are
 * issued for the `.ts.net` name only, never for an IP.
 */

export type TailnetKind = 'name' | 'ip' | null;

/** The host of a base URL, lower-cased, without port or brackets. */
export function hostName(baseUrl: string): string {
  const rest = baseUrl.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
  const host = rest.split(/[/?#]/)[0] ?? '';
  if (host.startsWith('[')) return host.slice(1, host.indexOf(']') === -1 ? undefined : host.indexOf(']')).toLowerCase();
  return host.replace(/:\d+$/, '').replace(/\.$/, '').toLowerCase();
}

function inCgnat(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const octets = m.slice(1).map(Number);
  if (octets.some((o) => o > 255)) return false;
  // 100.64.0.0/10: first octet 100, second 64–127.
  return octets[0] === 100 && octets[1]! >= 64 && octets[1]! <= 127;
}

function inTailscaleV6(host: string): boolean {
  return /^fd7a:115c:a1e0:/i.test(host);
}

/** `name` for a MagicDNS name, `ip` for a tailnet IP, null for anything else. */
export function tailnetKind(baseUrl: string): TailnetKind {
  const host = hostName(baseUrl);
  if (host === 'ts.net' || host.endsWith('.ts.net')) return 'name';
  if (inCgnat(host) || inTailscaleV6(host)) return 'ip';
  return null;
}

/** Why a tailnet address could not be reached, most likely cause first. Null for other addresses. */
export function tailnetUnreachable(baseUrl: string, slow: boolean): string | null {
  const kind = tailnetKind(baseUrl);
  const host = hostName(baseUrl);
  if (kind === 'ip') {
    return `${host} is a Tailscale address. Tailscale certificates are issued for the gateway's .ts.net name, not its 100.x address, so this device cannot trust it. Use the name "tailscale serve" prints (it ends in .ts.net). If that is not the cause, switch Tailscale on in its app on this device.`;
  }
  if (kind === 'name') {
    return slow
      ? `${host} is a Tailscale address and did not answer. Open the Tailscale app on this device and check it is connected, signed in to the same tailnet as the gateway, and that the gateway shows as online there.`
      : `${host} is a Tailscale address. Open the Tailscale app on this device and switch it on, signed in to the same tailnet as the gateway. If it is on, check the gateway is online in that app and that "tailscale serve" is still running on it.`;
  }
  return null;
}
