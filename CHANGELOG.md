# Changelog

All notable changes to Pocketgate. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

This file feeds the public changelog at https://chrisbrockllc.com/pocketgate/changelog. A version appears there once it is live in the App Store (detected automatically) or once its heading carries a release date. Write entries for people who use the app, not for contributors: one line per change, starting with a verb.

How to release: rename `## [Unreleased]` to `## [1.0.0] - YYYY-MM-DD` on the day the version goes live in a store, and add a fresh `## [Unreleased]` above it.

## [Unreleased]

### Added
- Get an alert when your agent waits for you, even with Pocketgate closed, sent by your own Hermes host through your ntfy topic or Pushover account. Needs the Pocketgate host plugin and the dashboard.
- Rename chats and gateways on Android.
- Rate Pocketgate from Settings on iPhone and iPad. After a few good days of use, Pocketgate may ask once for a store rating, never during a run or while something waits on you.
- Report a reply that offends you: Pocketgate opens an email with the reply quoted, and nothing is sent until you press Send.

### Changed
- Drag the model sheet on Android by its handle, and scroll the list inside it.
- Sign in on Android by pasting the pairing code from your server; scanning stays on iPhone and iPad, so the Android app carries no Google scanner library.
- Dictate on Android 13 or later only, where speech recognition runs on the device.

### Fixed
- Replies with a code block no longer grow to fill the screen and freeze the chat on Android.

## [1.0.0] - 2026-12-08

### Added
- Chat with the Hermes Agent gateway you run, with replies that stream in as they are written.
- See each turn's tool calls in one steps row, with every command and its output.
- Approve commands with a press and hold; deny with one tap. A single activation allows under VoiceOver or TalkBack.
- Find chats waiting on you under "Needs you", with a local alert that never shows the command on the lock screen.
- Sign in by scanning a QR code from your server, so your password never reaches the phone.
- Save several gateways and switch between them.
- Rename a saved gateway, or change its address or key, from its menu.
- Connect through the Hermes dashboard when your server runs one, or the API server otherwise.
- Read agent replies with Markdown formatting.
- Stop a run that is in progress.
- Try every screen in demo mode, with no server.
- See where a link in a reply really goes before it opens, with a warning when the text names a different site.
- Turn on "Confirm it's you before allowing" to require Face ID, Touch ID, fingerprint or your passcode before a command is allowed.
- Paste a pairing code when you cannot scan it.
- Start clean after a reinstall on iPhone and iPad: sign-ins from a deleted copy are forgotten.
- Pick the model for each chat when you connect through the Hermes dashboard.
- Attach photos and files to a message when you connect through the Hermes dashboard.
- Dictate a message with on-device speech recognition, where your device supports it.
- Keep an unsent draft in each chat.
- Answer the agent's questions, and its requests for a secret or the sudo password, inside the chat when you connect through the Hermes dashboard.
- Rename a chat on iPhone and iPad.
- Swipe a chat to rename or delete it.
- Browse chats by day.
- Open a tool call's full output.
- Copy or share a reply.
- Run a connection check that names the step that failed when you connect through the Hermes dashboard.
- Watch your server's load and token usage on the Server tab when you connect through the Hermes dashboard, with a notice when figures are stale or could not be read.
- Choose light, dark or system appearance.
- Use two-pane layouts on iPad.
- Use keyboard shortcuts with a hardware keyboard on iPad: new chat, search, settings, refresh, send, stop and focus the message box.
- Approve with Full Keyboard Access or Switch Control by activating Allow twice.

### Security
- Pair only inside the app: the server's code is no longer a link another app could receive.
- Send no cookies to your server and keep none on the phone.
- Keep no copy of server responses in the system cache on iPhone and iPad.
- Show hidden characters in password and secret requests, not only in commands.
