# Changelog

All notable changes to Pocketgate. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

This file feeds the public changelog at https://chrisbrockllc.com/pocketgate/changelog. A version appears there once it is live in the App Store (detected automatically) or once its heading carries a release date. Write entries for people who use the app, not for contributors: one line per change, starting with a verb.

How to release: rename `## [Unreleased]` to `## [1.0.0] - YYYY-MM-DD` on the day the version goes live in a store, and add a fresh `## [Unreleased]` above it.

## [Unreleased]

### Added
- Rate Pocketgate from Settings. After a few good days of use, Pocketgate may ask once for a store rating, never during a run or while something waits on you.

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
- Pick the model for each chat.
- Attach photos and files to a message.
- Dictate a message with on-device speech recognition.
- Keep an unsent draft in each chat.
- Answer the agent's questions, and its password and sudo requests, inside the chat.
- Rename chats, browse them by day, open full tool output, and copy or share replies.
- Run a connection check that names the step that failed.
- Watch your server's load and token usage on the Server tab, with a notice when figures are stale or could not be read.
- Choose light, dark or system appearance.
- Use iPad layouts, and approve by keyboard or Switch Control.

### Security
- Pair only inside the app: the server's code is no longer a link another app could receive.
- Send no cookies to your server and keep none on the phone.
- Keep no copy of server responses in the system cache on iPhone and iPad.
- Show hidden characters in password and secret requests, not only in commands.
