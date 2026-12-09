import { describe, expect, it } from 'vitest';

import { hostName, tailnetKind, tailnetUnreachable } from '../tailnet';

describe('tailnetKind', () => {
  it('recognizes MagicDNS names', () => {
    expect(tailnetKind('https://box.tail1234.ts.net')).toBe('name');
    expect(tailnetKind('https://BOX.tail1234.TS.NET:443/hermes')).toBe('name');
    expect(tailnetKind('https://box.tail1234.ts.net.')).toBe('name');
  });

  it('recognizes tailnet IPs in 100.64.0.0/10 and fd7a:115c:a1e0::/48', () => {
    expect(tailnetKind('https://100.64.0.1')).toBe('ip');
    expect(tailnetKind('https://100.127.255.254:9119')).toBe('ip');
    expect(tailnetKind('https://[fd7a:115c:a1e0::1]:443')).toBe('ip');
  });

  it('leaves other addresses alone', () => {
    expect(tailnetKind('https://100.63.255.255')).toBeNull();
    expect(tailnetKind('https://100.128.0.1')).toBeNull();
    expect(tailnetKind('https://hermes-gw.example.com')).toBeNull();
    expect(tailnetKind('https://notts.net')).toBeNull();
    expect(tailnetKind('https://ts.net.example.com')).toBeNull();
    expect(tailnetKind('https://10.0.0.5')).toBeNull();
  });
});

describe('hostName', () => {
  it('strips scheme, port, path and brackets', () => {
    expect(hostName('https://Box.ts.net:8443/a?b')).toBe('box.ts.net');
    expect(hostName('https://[fd7a:115c:a1e0::1]:443')).toBe('fd7a:115c:a1e0::1');
  });
});

describe('tailnetUnreachable', () => {
  it('points a 100.x address at the .ts.net name', () => {
    expect(tailnetUnreachable('https://100.101.1.2', false)).toMatch(/\.ts\.net name/);
  });

  it('tells a MagicDNS name to switch Tailscale on', () => {
    expect(tailnetUnreachable('https://box.tail1.ts.net', false)).toMatch(/switch it on/);
    expect(tailnetUnreachable('https://box.tail1.ts.net', true)).toMatch(/did not answer/);
  });

  it('says nothing for other hosts', () => {
    expect(tailnetUnreachable('https://example.com', false)).toBeNull();
  });
});
