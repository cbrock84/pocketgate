# Pocketgate plugin for Hermes Agent

Unofficial. Made for the [Pocketgate](https://github.com/cbrock84/pocketgate) app, not by Nous Research.

When your agent waits for you (an approval, a question, a sudo password) and nobody answers within 8 seconds, this plugin sends one short alert to **your own** ntfy topic or Pushover account. Tapping it opens Pocketgate on that chat. Allow still needs the hold in the app.

- The alert never contains the command or the question. By default it says "Your agent is waiting for you". Naming the chat is an opt-in.
- Nothing passes through Pocketgate or its developer. With ntfy.sh, alerts pass through ntfy.sh; with Pushover, through Pushover; both then through Apple or Google.
- Needs Hermes 0.21.6 or later and the dashboard (`hermes dashboard`), whose sign-in protects the plugin's routes.

## Install

```sh
hermes plugins install cbrock84/pocketgate/plugins/hermes/pocketgate --ref e54ae536f57329c845156aa8f20b11a09664bed5 --enable
```

Restart the Hermes gateway and the dashboard. Then in Pocketgate open **Settings → Alerts → When Pocketgate is closed**.

## Settings file

`<hermes home>/pocketgate/alerts.json` (mode 0600). The app writes it; you can edit it by hand. Keys the app does not show:

- `delay_seconds` (default 8): how long a prompt waits before an alert.
- `skip_platforms`: surfaces that draw their own prompt, so they never alert (CLI, TUI, Telegram and other messaging platforms by default).
- `ntfy.topic`: the plugin makes a random one; you may set your own, at your own risk on ntfy.sh.

The result of the last send is in `status.json` next to it.

Muted chats are in `mutes.json` (plugin 1.1.1 and later): chat ids with the time their mute ends, never more than 24 hours ahead. A muted chat's alert is held, not dropped: if the agent is still waiting when the mute ends, the alert goes out then.

## Remove

`hermes plugins remove pocketgate`, then delete `<hermes home>/pocketgate/`.
