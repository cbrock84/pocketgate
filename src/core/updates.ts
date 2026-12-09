/**
 * "Your gateway is out of date": compares the Hermes version and the
 * Pocketgate plugin version a gateway reports with what this app was built
 * against, and says what to update. Nothing is updated from the phone; plugin
 * updates are a pinned install the owner runs (D86: never automatic).
 */

import { installCommand, MIN_HERMES, versionAtLeast } from './hostAlerts';

/** The plugin version in plugins/hermes/pocketgate/plugin.yaml. `pnpm check:ui` keeps them equal. */
export const PLUGIN_VERSION = '1.2.0';
/** The commit the install command pins (Hermes accepts only a full SHA for --ref). */
export const PLUGIN_REF = 'a352e9b491c4fbdc413e4a09022bd182dcea4514';

export interface GatewayVersions {
  /** From /api/health; null when the gateway did not say. "0.0.0" is a source checkout. */
  hermes: string | null;
  /** null when the plugin is not installed. */
  plugin: string | null;
}

export interface UpdateNotice {
  id: 'hermes' | 'plugin';
  text: string;
  /** A command to copy, when there is one. */
  command?: string;
}

function known(version: string | null): version is string {
  return version !== null && version !== '' && version !== '0.0.0' && version !== '0' && version !== 'demo';
}

export function updateNotices(v: GatewayVersions): UpdateNotice[] {
  const out: UpdateNotice[] = [];
  if (known(v.hermes) && versionAtLeast(v.hermes, MIN_HERMES) === false) {
    out.push({
      id: 'hermes',
      text: `Hermes on your gateway is ${v.hermes}. Update it to ${MIN_HERMES} or later: alerts and some chat features need it.`,
    });
  }
  if (known(v.plugin) && versionAtLeast(v.plugin, PLUGIN_VERSION) === false) {
    out.push({
      id: 'plugin',
      text: `The Pocketgate plugin on your gateway is ${v.plugin}; this app expects ${PLUGIN_VERSION}. Run this on your gateway to update it, then restart Hermes.`,
      command: installCommand(PLUGIN_REF),
    });
  }
  return out;
}
