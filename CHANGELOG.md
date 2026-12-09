# Changelog

All notable changes to Pocketgate. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

This file feeds the public changelog at https://chrisbrockllc.com/pocketgate/changelog. A version appears there once it is live in the App Store (detected automatically) or once its heading carries a release date. Write entries for people who use the app, not for contributors: one line per change, starting with a verb.

How to release: rename `## [Unreleased]` to `## [1.0.0] - YYYY-MM-DD` on the day the version goes live in a store, and add a fresh `## [Unreleased]` above it.

## [Unreleased]

### Added
- Get an alert when your agent waits for you, even with Pocketgate closed, sent by your own Hermes host through your ntfy topic or Pushover account. Needs the Pocketgate host plugin and the dashboard.
- Rename chats and gateways on Android.
- Rate Pocketgate from Settings on iPhone and iPad. After a few good days of use, Pocketgate may ask once for a store rating, never during a run or while something waits on you.
- See when another chat needs you from inside any chat, and open it with one tap from a sheet of active chats. Pocketgate checks what is running every 25 seconds while it is open.
- See how full a chat's context is and the gateway's cache hit rate, from Context in the + menu. A line appears under the chat's header when context runs low. Needs a gateway that reports these figures.
- See tables in replies as grids that scroll sideways, and copy a table into a spreadsheet with Copy table.
- See checklists in replies as checkboxes.
- Choose reply text size, line spacing and a true-black dark mode under Settings > Reading.
- Hear a reply read aloud with your device's own voice: tap Read under it. Code and tables are named, not read out.
- Search models, star favorites, and choose how hard the agent thinks for each chat, from 1.2's redesigned model sheet. Needs a dashboard gateway that reports reasoning levels.
- Open Chat options from the + menu: model, thinking, share and export in one sheet.
- See a line under the chat header when your gateway no longer offers the chat's model, with a shortcut to pick another.
- Export a chat as a Markdown file from Chat options. On a dashboard gateway, export the full record Hermes keeps as JSON, after a warning that it holds every command's output.
- See what changed after each update, once, and again any time from Settings > What's new.

### Changed
- Chat rows say Needs you or Working instead of showing a dot.
- The Jump to latest button is easier to tap.
- Paste a code is a full button under Scan QR code on the Add gateway screen. A code that fails to scan now says what was read and suggests pasting it instead.
- The app calls the computer your agent runs on "gateway" everywhere, including the Gateway screen (was Server).
- Drag the model sheet on Android by its handle, and scroll the list inside it.

## [1.0.0] - 2026-12-08

### Added
- Chat with the Hermes Agent gateway you run, with replies that stream in as they are written.
- See each turn's tool calls in one steps row, with every command and its output.
- Approve commands with a press and hold; deny with one tap. A single activation allows under VoiceOver or TalkBack.
- Find chats waiting on you under "Needs you", with a local alert that never shows the command on the lock screen.
- Sign in by scanning a QR code from your server, so your password never reaches the phone.
- Save several gateways and switch between them.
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
- Browse chats by day.
- Open a tool call's full output.
- Copy or share a reply.
- Run a connection check that names the step that failed when you connect through the Hermes dashboard.
- Watch your server's load and token usage on the Server tab when you connect through the Hermes dashboard, with a notice when figures are stale or could not be read.
- Choose light, dark or system appearance.
- Use two-pane layouts on iPad.
- Approve with Full Keyboard Access or Switch Control by activating Allow twice.

### Security
- Pair only inside the app: the server's code is no longer a link another app could receive.
- Send no cookies to your server and keep none on the phone.
- Keep no copy of server responses in the system cache on iPhone and iPad.
- Show hidden characters in password and secret requests, not only in commands.
