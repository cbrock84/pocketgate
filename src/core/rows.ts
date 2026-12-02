/**
 * What the chat screen draws: transcript items with each turn's tool calls
 * folded into one "steps" chip, placed where the turn's first tool ran.
 * A turn starts at each user message.
 */

import type { ChatItem, ToolStatus } from './transcript';

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>;

export interface StepsRow {
  kind: 'steps';
  id: string;
  steps: ToolItem[];
  status: ToolStatus;
  /** "1 step · df -h /" */
  label: string;
}

export type Row = Exclude<ChatItem, ToolItem> | StepsRow;

export function stepsLabel(steps: readonly ToolItem[]): string {
  const count = `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`;
  let latest: string | undefined;
  for (let i = steps.length - 1; i >= 0 && latest === undefined; i--) {
    const args = steps[i]?.args?.trim();
    if (args) latest = args.split('\n')[0];
  }
  latest ??= steps[steps.length - 1]?.tool;
  return latest ? `${count} · ${latest}` : count;
}

function statusOf(steps: readonly ToolItem[]): ToolStatus {
  if (steps.some((s) => s.status === 'running')) return 'running';
  if (steps.some((s) => s.status === 'failed')) return 'failed';
  return 'done';
}

export function toRows(items: readonly ChatItem[]): Row[] {
  const rows: Row[] = [];
  let chip: StepsRow | null = null;
  for (const item of items) {
    if (item.kind === 'user') chip = null;
    if (item.kind !== 'tool') {
      rows.push(item);
      continue;
    }
    if (chip) {
      chip.steps.push(item);
    } else {
      chip = { kind: 'steps', id: `steps-${item.id}`, steps: [item], status: 'done', label: '' };
      rows.push(chip);
    }
  }
  for (const row of rows) {
    if (row.kind === 'steps') {
      row.status = statusOf(row.steps);
      row.label = stepsLabel(row.steps);
    }
  }
  return rows;
}
