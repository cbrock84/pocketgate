/**
 * The seam between screens and a Hermes server.
 *
 * Three implementations: `DashboardClient` (the Hermes dashboard, D11),
 * `HermesClient` (the gateway API server, "Basic" mode), and `DemoGateway` (canned, offline, for App Review and first-run exploration).
 * Screens only see this interface, so demo mode exercises the same UI paths.
 */

import type { ApprovalChoice, ApprovalRequest, ChatEvent } from './events';
import type { ServerSource } from './serverStats';

export interface SessionSummary {
  id: string;
  title: string | null;
  preview: string | null;
  /** Unix seconds. */
  lastActive: number | null;
  messageCount: number | null;
}

export interface HistoryMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  toolName?: string;
}

export interface ConnectionReport {
  ok: boolean;
  /** Feature flags from `/v1/capabilities`, when the server returned them. */
  features: Record<string, boolean>;
  missing: string[];
  message: string;
}

export interface StreamHandle {
  /** Resolves when the stream closes, for any reason. */
  done: Promise<void>;
  /** Stops watching. On the runs transport the run keeps going on the gateway. */
  abort(): void;
  /** Reconnect now instead of waiting out the retry delay (the app came to the foreground). */
  wake?(): void;
}

export interface Gateway {
  readonly kind: 'hermes' | 'demo';
  testConnection(): Promise<ConnectionReport>;
  listSessions(): Promise<SessionSummary[]>;
  createSession(title?: string): Promise<SessionSummary>;
  renameSession(id: string, title: string): Promise<void>;
  deleteSession(id: string): Promise<void>;
  getMessages(sessionId: string): Promise<HistoryMessage[]>;
  sendMessage(sessionId: string, text: string, onEvent: (event: ChatEvent) => void): StreamHandle;
  stopRun(runId: string): Promise<void>;
  resolveApproval(approval: ApprovalRequest, choice: ApprovalChoice): Promise<void>;
  /** Close any open connection. Called when the person switches gateways or signs out. */
  dispose?(): void;
  /** Full-text search of stored sessions. Only the dashboard offers it (D11). */
  searchSessions?(query: string): Promise<SessionSummary[]>;
  /** Host stats, usage, scheduled jobs and status for the Server tab (D18). Dashboard and demo only. */
  readonly server?: ServerSource;
}

/** Features the chat flow depends on. Missing ones are reported, not fatal. */
export const REQUIRED_FEATURES = ['session_chat_stream', 'run_approval', 'run_stop'] as const;
