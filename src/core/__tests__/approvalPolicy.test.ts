import { describe, expect, it } from 'vitest';
import { parseApprovalPolicy, POLICY_COPY } from '../approvalPolicy';

describe('parseApprovalPolicy', () => {
  it('reads the three Hermes modes', () => {
    expect(parseApprovalPolicy('manual')).toBe('manual');
    expect(parseApprovalPolicy(' Smart ')).toBe('smart');
    expect(parseApprovalPolicy('off')).toBe('off');
  });
  it('treats a YAML false as off', () => {
    expect(parseApprovalPolicy(false)).toBe('off');
  });
  it('says unknown rather than guessing', () => {
    for (const v of [undefined, null, true, 'auto', '', 3]) expect(parseApprovalPolicy(v)).toBe('unknown');
  });
  it('never calls smart mode safe, and warns only for off', () => {
    expect(POLICY_COPY.smart.detail).toMatch(/misjudge/);
    expect(POLICY_COPY.smart.tone).toBe('caution');
    expect(Object.entries(POLICY_COPY).filter(([, c]) => c.tone === 'warn').map(([k]) => k)).toEqual(['off']);
  });
});
