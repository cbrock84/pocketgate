# Pocketgate plugin for Hermes Agent

Unofficial. Made for the [Pocketgate](https://github.com/cbrock84/pocketgate) app, not by Nous Research.

When your agent waits for you (an approval, a question, a sudo password) and nobody answers within 8 seconds, this plugin sends one short alert to **your own** ntfy topic or Pushover account. Tapping it opens Pocketgate on that chat. Allow still needs the hold in the app.

From 1.2.0 it can also say "Your agent is done" when a run that took at least a set number of minutes finishes or fails (off by default; set it in the app). A run you stop yourself never alerts. It uses the `pre_llm_call` hook (it adds nothing to the prompt and never blocks a turn) and `on_session_end`, which Hermes fires at the end of each turn.

- The alert never contains the command or the question. By default it says "Your agent is waiting for you". Naming the chat is an opt-in.
- Nothing passes through Pocketgate or its developer. With ntfy.sh, alerts pass through ntfy.sh; with Pushover, through Pushover; both then through Apple or Google.
- Needs Hermes 0.21.6 or later and the dashboard (`hermes dashboard`), whose sign-in protects the plugin's routes.

## Install

```sh
hermes plugins install cbrock84/pocketgate/plugins/hermes/pocketgate --ref 86c1a08fa168267bf0732b113d1de2bcac3ad4a6 --enable
```

Restart the Hermes gateway and the dashboard. Then in Pocketgate open **Settings → Alerts → When Pocketgate is closed**.

## Settings file

`<hermes home>/pocketgate/alerts.json` (mode 0600). The app writes it; you can edit it by hand. Keys the app does not show, or shows only in part:

- `delay_seconds` (default 8): how long a prompt waits before an alert.
- `skip_platforms`: surfaces that draw their own prompt, so they never alert (CLI, ACP, Telegram and other messaging platforms by default). Not `tui`: Hermes runs dashboard chats, Pocketgate's included, as `tui`, so 1.1.x skipped every one. 1.2.0 drops `tui` from settings that 1.1.x saved; add it back by hand only if you never use the dashboard, and set `"version": 2` in the file too, or 1.2.0 drops it again.
- Long scheduled (cron) runs never send a done alert; job alerts are planned separately.
- `finished_after_minutes` (0 to 240, default 0 = off): alert when a run that took at least this long ends.
- `ntfy.topic`: the plugin makes a random one; you may set your own, at your own risk on ntfy.sh.

The result of the last send is in `status.json` next to it.

Muted chats are in `mutes.json` (plugin 1.1.1 and later): chat ids with the time their mute ends, never more than 24 hours ahead. A muted chat's alert is held, not dropped: if the agent is still waiting when the mute ends, the alert goes out then.

## Remove

`hermes plugins remove pocketgate`, then delete `<hermes home>/pocketgate/`.
