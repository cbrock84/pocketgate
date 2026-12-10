/**
 * How the gateway handles risky commands (roadmap 1.2, D81 item 7): shown, never
 * changed from the phone (D69: no auto-approve from Pocketgate).
 *
 * Hermes `config.get {key: 'approvals.mode'}` answers manual, smart or off
 * (hermes-agent approval/context.py _VALID_MODES, v1.0.0). An older Hermes or a
 * gateway that cannot say gives "unknown", and the app says so rather than guess.
 */

export type ApprovalPolicy = 'manual' | 'smart' | 'off' | 'unknown';

export function parseApprovalPolicy(raw: unknown): ApprovalPolicy {
  // YAML 1.1 reads a bare `off` as false; Hermes normalizes it, but an older one may echo the bool.
  if (raw === false) return 'off';
  if (typeof raw !== 'string') return 'unknown';
  const v = raw.trim().toLowerCase();
  return v === 'manual' || v === 'smart' || v === 'off' ? v : 'unknown';
}

export interface PolicyCopy {
  label: string;
  detail: string;
  /** Off runs everything unasked: the one state worth a warning color. */
  tone: 'calm' | 'caution' | 'warn' | 'muted';
}

export const POLICY_COPY: Record<ApprovalPolicy, PolicyCopy> = {
  manual: {
    label: 'Asks first',
    detail: 'Your agent asks before it runs a command Hermes flags as risky.',
    tone: 'calm',
  },
  smart: {
    label: 'Smart checks',
    detail: 'A second model approves commands it judges safe and asks you about the rest. It can misjudge a command.',
    tone: 'caution',
  },
  off: {
    label: 'Never asks',
    detail: 'Approvals are off on this gateway. Your agent runs every command without asking.',
    tone: 'warn',
  },
  unknown: {
    label: 'Not reported',
    detail: 'This gateway doesn’t say how it handles risky commands.',
    tone: 'muted',
  },
};

/** Where the setting lives, said once under the chip: Pocketgate never changes it. */
export const POLICY_NOTE =
  'This is the gateway’s saved setting for its current profile. A gateway started with --yolo, or a chat switched to skip approvals on a computer, isn’t shown here.';
