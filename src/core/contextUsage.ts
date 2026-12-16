/**
 * How full the model's context is for one chat, from Hermes' `session.usage`
 * reply or the `usage` block on `message.complete` (D81 item 4).
 *
 * Older gateways send neither, so every caller must treat "no figures" as the
 * normal case and show nothing.
 */

import type { LimitNear } from './gatewayInfo';

export interface ContextUsage {
  used: number;
  max: number;
  percent: number;
  /** Only present when the provider reported cache reads. */
  cacheHitPct?: number;
  compressions?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** The gateway guessed the figure instead of counting it. */
  estimated?: boolean;
}

export const CONTEXT_LOW = 75;
export const CONTEXT_FULL = 90;

export type ContextLevel = 'unknown' | 'ok' | 'low' | 'full';

function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function parseContextUsage(raw: unknown): ContextUsage | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const used = num(r.context_used) ?? num(r.context_tokens);
  const max = num(r.context_max) ?? num(r.context_length);
  if (used === undefined || max === undefined || max === 0) return null;
  const percent = num(r.context_percent) ?? Math.round((used / max) * 1000) / 10;
  const usage: ContextUsage = { used, max, percent: Math.min(100, percent) };
  const cacheHitPct = num(r.cache_hit_pct);
  if (cacheHitPct !== undefined) usage.cacheHitPct = cacheHitPct;
  const compressions = num(r.compressions) ?? num(r.compression_count);
  if (compressions !== undefined) usage.compressions = compressions;
  const inputTokens = num(r.input) ?? num(r.input_tokens);
  if (inputTokens !== undefined) usage.inputTokens = inputTokens;
  const outputTokens = num(r.output) ?? num(r.output_tokens);
  if (outputTokens !== undefined) usage.outputTokens = outputTokens;
  if (r.context_estimated === true) usage.estimated = true;
  return usage;
}

export function contextLevel(usage: ContextUsage | undefined): ContextLevel {
  if (!usage) return 'unknown';
  if (usage.percent >= CONTEXT_FULL) return 'full';
  if (usage.percent >= CONTEXT_LOW) return 'low';
  return 'ok';
}

export type StatusSlot =
  | { kind: 'needs'; count: number }
  /** `limit`: a plan limit is near too, so the ring carries its dot (1.4). */
  | { kind: 'context'; level: 'low' | 'full'; percent: number; limit?: LimitNear }
  /** A plan limit is near while context is fine: the ring with its dot (1.4, gatewayInfo.ts nearLimit). */
  | { kind: 'limit'; limit: LimitNear; usage?: ContextUsage }
  /** The chat's model is not offered by the gateway any more (1.2). */
  | { kind: 'model'; model: string };

/**
 * The one status line under a chat's header. Other chats waiting on the person
 * come first; a missing model second (replies will fail); low context third,
 * marked when a plan limit is near too; a near plan limit fourth; otherwise nothing.
 */
export function statusSlot(input: { othersNeeding: number; usage?: ContextUsage; modelMissing?: string | null; limit?: LimitNear | null }): StatusSlot | null {
  if (input.othersNeeding > 0) return { kind: 'needs', count: input.othersNeeding };
  if (input.modelMissing) return { kind: 'model', model: input.modelMissing };
  const level = contextLevel(input.usage);
  if ((level === 'low' || level === 'full') && input.usage) {
    const slot: StatusSlot = { kind: 'context', level, percent: Math.round(input.usage.percent) };
    return input.limit ? { ...slot, limit: input.limit } : slot;
  }
  if (input.limit) return input.usage ? { kind: 'limit', limit: input.limit, usage: input.usage } : { kind: 'limit', limit: input.limit };
  return null;
}
