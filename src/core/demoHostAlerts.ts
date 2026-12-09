/**
 * Alert settings in demo mode (D59): behaves like the host plugin, stores
 * nothing beyond memory and sends nothing anywhere.
 */

import type { HostAlertsChange, HostAlertsSource, HostAlertsView } from './hostAlerts';

export function demoHostAlerts(now: () => number = () => Date.now() / 1000): HostAlertsSource {
  const view: HostAlertsView = {
    enabled: false,
    service: '',
    ready: false,
    configured: false,
    ntfyServer: 'https://ntfy.sh',
    ntfyTopic: '',
    ntfyTokenSet: false,
    subscribeUrl: null,
    pushoverAppTokenSet: false,
    pushoverUserKeySet: false,
    alertId: null,
    label: '',
    nameChat: false,
    delaySeconds: 8,
    finishedAfterMinutes: 0,
    last: null,
    mutes: [],
  };
  const configured = () =>
    view.service === 'ntfy' ? !!view.ntfyTopic : view.service === 'pushover' ? view.pushoverAppTokenSet && view.pushoverUserKeySet : false;
  const snapshot = (): HostAlertsView => {
    view.configured = configured();
    view.ready = view.enabled && view.configured;
    view.subscribeUrl = view.ntfyTopic ? `${view.ntfyServer}/${view.ntfyTopic}` : null;
    view.mutes = view.mutes.filter((m) => m.until.getTime() > now() * 1000);
    return { ...view, last: view.last ? { ...view.last } : null, mutes: [...view.mutes] };
  };
  return {
    capabilities: async () => ({ version: 'demo', hermesVersion: 'demo', inputHooks: true, features: ['alerts', 'mute', 'finished'] }),
    get: async () => snapshot(),
    async update(change: HostAlertsChange) {
      if (change.unmute !== undefined) view.mutes = view.mutes.filter((m) => m.sessionId !== change.unmute);
      if (change.mute) {
        const { session_id, seconds } = change.mute;
        view.mutes = [...view.mutes.filter((m) => m.sessionId !== session_id), { sessionId: session_id, until: new Date((now() + Math.min(seconds, 86400)) * 1000) }];
      }
      if (change.mute || change.unmute !== undefined) return snapshot();
      if (change.service !== undefined) view.service = change.service;
      if (change.ntfy_server !== undefined) {
        if (!/^https:\/\/[^\s/]+$/.test(change.ntfy_server)) throw new Error('The ntfy server must be an https:// address.');
        view.ntfyServer = change.ntfy_server;
      }
      if (change.ntfy_token !== undefined) view.ntfyTokenSet = change.ntfy_token !== '';
      if (change.pushover_app_token !== undefined) view.pushoverAppTokenSet = change.pushover_app_token !== '';
      if (change.pushover_user_key !== undefined) view.pushoverUserKeySet = change.pushover_user_key !== '';
      if (change.label !== undefined) view.label = change.label.slice(0, 40);
      if (change.name_chat !== undefined) view.nameChat = change.name_chat;
      if (change.finished_after_minutes !== undefined) view.finishedAfterMinutes = change.finished_after_minutes;
      if (change.rotate_topic || (view.service === 'ntfy' && !view.ntfyTopic)) {
        view.ntfyTopic = `pg-demo${Math.random().toString(16).slice(2, 10)}`;
      }
      view.alertId ??= '0000000000000000';
      if (change.enabled !== undefined) {
        if (change.enabled && !configured()) {
          throw new Error(view.service === 'pushover' ? 'Pushover needs both the application token and your user key.' : 'Choose ntfy or Pushover first.');
        }
        view.enabled = change.enabled;
      }
      return snapshot();
    },
    async sendTest() {
      if (!configured()) throw new Error('Choose ntfy or Pushover first.');
      view.last = { at: new Date(now() * 1000), ok: true, error: null, test: true };
      return snapshot();
    },
  };
}
