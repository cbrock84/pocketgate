# Changelog

All notable changes to Pocketgate. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

This file feeds the public changelog at https://chrisbrockllc.com/pocketgate/changelog. A version appears there once it is live in the App Store (detected automatically) or once its heading carries a release date. Write entries for people who use the app, not for contributors: one line per change, starting with a verb.

How to release: rename `## [Unreleased]` to `## [1.0.0] - YYYY-MM-DD` on the day the version goes live in a store, and add a fresh `## [Unreleased]` above it.

## [Unreleased]

## [1.3.1] - 2026-12-28

### Availability
- iPhone and iPad: on the App Store since December 29, 2026.
- Android: on Google Play since December 28, 2026. This update also brings the 1.2.0 and 1.3.0 changes that apply to Android.

### Fixed
- Renaming and deleting chats works again on Hermes 1.0 dashboards, which refused both with "this app is out of sync". Older dashboards work as before.
- When your gateway won't rename or delete a chat, Pocketgate says why, such as the agent still working in it or another chat already having that name.
- Android: sending messages, approvals, Stop and attachments work on Hermes 1.0 gateway sessions. The 1.1.0 app couldn't send there.
- Android: touching and holding a chat or an agent keeps its menu open when you lift your finger, so you can reach Rename, Pin and New chat. Before, lifting your finger opened the chat instead.

## [1.3.0] - 2026-12-22

### Availability
- iPhone and iPad: on the App Store since December 22, 2026.
- Android: these changes arrived in 1.3.1.

### Added
- Android: Pocketgate may ask you to rate it on Google Play, on the same calm-moment rules as on iPhone and iPad, and Settings has a Rate Pocketgate row.
- Agents, in the Chats menu: each profile on your gateway as an agent with its own ongoing chat, showing its latest line and when. Tap one to open its chat. Your gateway's own agent also has New chat: touch and hold it. A profile your gateway lists but isn't running shows as not running and can't be opened. In a chat with any other agent, Branch from here, Send as a new chat, Regenerate as new chat and Rename aren't offered. Needs the Hermes dashboard (not the API server). Works in demo mode too.
- A starting instruction for each gateway (Settings, New chats): every new chat you start from Pocketgate on that gateway tells your agent it, without adding it to your message. Chats you already have aren't changed, and each chat keeps the instruction it started with, shown in a small Starting instruction note at its top that says whether it was sent. A gateway whose Hermes has no way to take it gets nothing, and the note says so. On a Hermes 1.0 gateway session, a message with an image or PDF goes without it, so Hermes's own notes on the file reach your agent, and the note says that message went without it. Up to 1,000 characters; Sign out keeps it, Forget gateway clears it.
- A message your gateway never showed it got now says so above the message box, with Check, Resend and Edit. Check looks for it in the chat on your gateway without sending anything: if it's there, the note goes and any reply shows. Resend asks first and warns it may arrive twice (on a Hermes 1.0 gateway, which drops a copy it already has, it says so). Edit puts it back in the message box. Nothing is ever sent again by itself, and messages queued behind it wait in the message box. Works in demo mode too.
- Shrink an approval or a question to read the chat behind it: tap Shrink on the card, and a small Approval waiting or Question waiting pill stays above the message box (a question's stays in its place in the chat). Tap the pill to bring the card back, with what you picked and typed still there. The pill can't allow, deny or answer: Allow still needs the full card and its hold. A new approval or question in that chat brings the card back by itself.
- A Gateway section in Settings for the gateway in use: Status & stats, Usage, Scheduled jobs, Providers, Models, Skills, Connectors and Logs, each on its own read-only screen. Providers says which are signed in or have a key set (never the key itself) and which one is active; Models lists what each provider offers and the default for new chats; Skills shows each skill, whether it is on and where it came from; Connectors shows each one's state and tool count; Logs shows recent lines, newest first, with a level filter, hiding anything that looks like a key or token. A part your gateway's Hermes doesn't offer says so in one line. Works in demo mode too.
- Usage shows your providers' plan limits when they report any, and the context ring in a chat gets a small dot, with a line in its sheet, once a limit on the chat's provider is 80% used or the provider is paused for a rate limit.
- Scheduled jobs: tap a job on the Scheduled jobs screen to see its schedule, next and last run, prompt, recent runs, and every other setting it has (model, skills, toolsets and the rest) under Advanced. Run it now, pause or resume it, stop a run that is working, edit it, or delete it; add one with New job. Editing changes the name, schedule, prompt, whether it runs and where it delivers, and keeps every other setting as it is. Each change asks first, naming the gateway and what will change. Run now doesn't hold up the screen: it says the run was requested and the run shows under Recent runs when it's done. A job that has run its last time shows as Finished and can't be paused or resumed. On a gateway whose Hermes can only list jobs, the controls are hidden from the start, with a note. Works in demo mode too, where nothing leaves the phone.
- Inbox: a filter in Chats for your scheduled jobs' results, each named by its job. A job's result can't take messages on the gateway, so its chat shows Reply in place of the message box: Reply starts a new chat with the result quoted in the message box, for you to add to and send. The Inbox chip shows how many are unread, and the Inbox shows under every gateway too. A job's result opened from search or elsewhere also shows Reply, as does one whose message the gateway refused. Shown only when your gateway says where its chats come from (Hermes 1.0), so an older gateway never shows an empty Inbox, and a failed listing says so rather than showing none. Works in demo mode too.
- Tasks: see and change the tasks on your gateway's Hermes Kanban board, from Tasks in the Chats menu or the Gateway section in Settings. A phone shows one column at a time, picked from a row of columns with their counts; an iPad or other wide window shows them side by side. Each task shows its title, column, priority and agent; open one for its description, latest handoff, linked tasks and comments. Move it to another column, edit its title, description and priority, archive it, or delete it (which can't be undone); add one with Add task, which goes to Triage so no agent starts on it until you move it to Ready. Each change asks first, naming the gateway. A chat whose agent put tasks on the board shows a line above the message box, such as "2 board tasks, 1 open", that opens them; each task links back to the chat it came from. The board refreshes every 30 seconds while open, and when you pull down. Hidden on a gateway whose Hermes has no Kanban board or has it turned off. Works in demo mode too, where nothing leaves the phone.
- Android: share text, links, pictures, PDFs, JSON and other text files into Pocketgate from other apps. Pick a chat, or New chat, on the gateway named at the top, and what you shared goes into that chat's message box as a draft. Nothing is sent until you press Send. Up to four files of 10 MB each, as with the attach button.
- Android: approval and question alerts have their own Needs you channel in the system's notification settings, and, on Android 12 and later, buttons: Deny on an approval, and Reply on a question. A question's own answers get buttons only once alerts can show the question itself, so you never answer a question you haven't read. Every button opens Pocketgate first, so a locked phone asks to be unlocked, and with Lock after a minute away on, a button does nothing until you unlock Pocketgate too. There is never an Allow button.
- Android: Back steps out on tablets and foldables the way it does on a phone: the second chat closes, then a hidden chat list comes back, then the open chat closes. Back on an approval puts it off; it never allows or denies.
- Android: Hide in recent apps (Settings, Privacy & Security) shows a blank card for Pocketgate in recent apps. On Android 13 and later screenshots still work; on older versions it also blocks screenshots.
- Lock after a minute away (Settings, Privacy & Security): Pocketgate asks for your fingerprint, face or screen lock (Face ID, Touch ID or passcode on iPhone and iPad) when you come back after a minute or more, and when it starts. Off by default.
- Android 13 and later: touch and hold the Pocketgate icon for New chat by voice. It opens the Chats list with a New chat by voice button; one tap starts the chat and dictation.
- Android: a Needs you tile for Quick Settings. It opens Needs you, and shows no count or state, since the shade can be pulled down on a locked phone.
- Android: a Needs you widget for your Home Screen. It shows how many approvals and questions wait, and the time that was last true, from the last time Pocketgate ran. No chat names and no buttons. Tap it to open Needs you.
- Android: links in replies and in Settings open in a browser tab in Pocketgate's colors; Back returns to the app.
- Pin a chat to keep it at the top of the Chats list, from its long-press menu. Pins stay in the order you made them, newest first, whatever happens in the chat; a pinned chat that waits on you shows under Needs you until you answer. Swipe a pinned chat to unpin it. Unpinning only takes the pin off: the chat stays on your gateway.
- Quote a message in your reply: long-press it and choose Quote. The message goes into the message box as a quote, ahead of anything you have typed, with long messages and code shortened.
- Paste a long text (4,000 characters or more) and choose whether to send it as a file or keep it as text. A paste sent as a file can be put back as text until you send or leave the chat. Needs a gateway that takes files.
- Copy a chat's ID from Chat options, or from the chat's long-press menu on the Chats list.
- Tap a picture in Files to see it full screen. Pinch or double-tap to zoom, drag to look around, and drag down to close. Save a copy from there too.
- Read PDFs in Files on iPhone and iPad. Links inside a PDF don't open anything. PDFs over 15 MB, and PDFs on Android, offer Save a copy instead.
- Chats you opened earlier open at once, then refresh quietly behind what you see. The top three chats on the Chats list are read ahead too, pinned ones first. Kept in memory only, for up to 20 chats, and cleared when you forget or switch gateways.
- Keep typing while the connection is reconnecting: your message is kept, and Send when reconnected holds it until the connection is back and the agent is free. Take it back with its ✕. If the agent is still working or waiting on you once it reconnects, the message returns to the message box instead of sending.
- When the agent asks you something and you scroll away from the question, a bar above the message box takes you back to it with Answer.
- Play small videos in Files, and listen to audio there: MP4 and MOV on iPhone, iPad and Android, WebM on Android; M4A, MP3 and WAV on both, Ogg and FLAC on Android. Nothing plays until you tap play. Files over 25 MB, and files that aren't what their name says, offer Save a copy instead.
- Touch and hold the Pocketgate icon on your Home Screen for New chat and Needs you. New chat starts a chat once your gateway is connected; Needs you opens the Chats list at Needs you. Neither names any of your chats.
- Branch from here: touch and hold an agent reply to start a new chat with everything up to that reply. On the newest reply, Regenerate as new chat asks your message again in a new chat, so you can compare answers. The original chat stays as it is. Works on Hermes 1.0 gateway sessions too, except from a part of the chat your gateway has compressed. Not on replies to messages with files.
- Hide the chat list on iPad and other wide windows, so the open chat fills the window: tap the sidebar button at the top of the chat, or press Command-Shift-L. Tap it again to bring the list back. Pocketgate remembers your choice on this device, and the list comes back on its own whenever no chat is open.
- Every approval shows the chat's working folder, when your gateway reports it. Long paths are shortened in the middle; VoiceOver reads the full path. In demo mode, the home folder shows as ~.
- Switch gateways from the Chats list: tap the gateway name at the top and pick another saved gateway. Switching closes the old connection first, and each gateway keeps its own chats, pins, drafts and saved transcripts.
- Open a link like pocketgate://connect?gateway=https://…&name=Home to fill in a gateway's address and name on the Connect screen. You still sign in or paste the key yourself. A link that carries a key, token or password fills in nothing, and Pocketgate says why.
- Filter the Chats list by Unread or Working. Unread chats have a dot and a bold title: something happened in them since you last had them open on this device. Working shows chats whose agent is running now; on a Basic (API server) connection, only runs started from this device. Chats that need you stay at the top under every filter. Read marks stay on this device, per gateway; the first time you open this version, every chat starts as read.
- Connect to a gateway behind Cloudflare Access with a service token, or behind another sign-in proxy with up to four custom headers. Add them while connecting, or later from the gateway's ••• menu in Settings under Proxy sign-in. They are kept in this device's secure keychain, shown only as saved, and sent only to that gateway.
- Every approval names the gateway it will run on, by the name you saved it under: on the approval itself, on the Waiting for you line in the chat, and beside Needs you on the Chats list. A gateway whose saved name is its address, or a name with hidden characters or line breaks, or one mixing Latin with Cyrillic or Greek letters, shows as This gateway; rename it in Settings to see its name.
- Open two chats side by side on iPad and other wide windows: touch and hold a chat in the Chats list and choose Open beside, or use the split button at the top of the open chat. Tap a chat to type into it; a bar under its title shows which one has the keyboard. With a keyboard on iPad, Command-\ switches to the other chat, and if you were typing, the text cursor moves with it (not yet on Android). Swap sides or close the second chat from the buttons at the top of it, or press Command-Shift-W to close it. Needs a window at least 1,000 points wide beside the list, such as a 13-inch iPad in landscape; on an 11-inch iPad, Open beside hides the chat list to make room and closing the second chat brings it back. When the window gets too narrow, the chat you were typing in stays and the other comes back when there is room again. Approvals show one at a time, over the chat that asked, and name that chat; the card stays put while it is open, moving only to stay over its chat when the window changes size, and Decide later stays with the chat if you swap sides.
- Change a chat's working folder from Chat options: pick a folder your gateway lists, starting from the chat's own folder (you can go up, but never to the top of the drive), then confirm a step that shows the folder the chat leaves and the one it goes to. The next messages run in the new folder; nothing on your gateway is moved or deleted. Not while the agent is working in the chat, and not yet on Hermes 1.0 gateway sessions; the sheet says so as soon as it opens.
- Chat options shows the chat's working folder.
- See the Hermes profiles on the gateway you're using in Settings, when it has more than one: which profile's chats the Chats list shows, the default profile, and each profile's chat count and model. Chats from other profiles aren't opened from Pocketgate yet.
- Chat rows show how many steps the agent took, and the messaging app a chat came from, such as Telegram or Discord, when your gateway's chat list includes them (Hermes 1.0). For a chat Hermes has compressed, the count covers its newest part. The app name is what the chat's creator reported, so treat it as a hint, not proof. Chats started in Pocketgate, the CLI or the terminal show no app. VoiceOver reads both.
- With two or more gateways saved, the others are watched while Pocketgate is open: a chat waiting on you on another gateway shows under Needs you, with that gateway's name. Tap Open to switch to that gateway and open the chat, where you answer it as usual; nothing is approved or answered from the row. Up to three other gateways are watched, about once a minute, only while Pocketgate is on screen, never in the background. A watched gateway whose sign-in has expired or that can't be reached shows one quiet line under Needs you; tap it to go to Settings. Whether a chat waits is known on Hermes dashboards; a gateway connected with an API key shows only that line when something is wrong.
- With two or more gateways saved, Chats is one list across them, newest first, with Needs you on top and each chat marked with its gateway's name. Tap the gateway name at the top to show All gateways or just one; Switch gateway is in the same menu. Tapping a chat from another gateway switches to it and opens the chat. On those rows you can pin, mark Done and copy the chat ID; rename, delete and mute after switching. Search and New chat use the gateway you're on, and say which. Project shows while you're looking at that gateway alone. Other gateways' chats refresh about once a minute while Pocketgate is open; their titles and previews stay in memory and are never saved. Your choice of gateways is remembered on this device.
- Show one project at a time on the Chats list: the Project filter, beside All, Unread and Working, lists the folders your recent chats work in by name, with the full path and how many recent chats each holds (not counting chats under Needs you), and Folder not known for the rest. On Android the path and count share the line with the name. Shown when your gateway's chat list includes each chat's folder (the Hermes 1.0 dashboard). Folders are never saved on your phone.

### Changed
- The Chats menu item Gateway is now Gateway status and opens Status & stats; the rest of the gateway's screens are in Settings, under Gateway. The Activity screen is now called Scheduled jobs.
- Editing a message and sending it as a new chat now works on Hermes 1.0 gateway sessions too, instead of saying it isn't available, except from a part of the chat your gateway has compressed.
- A question from your agent now says the agent is paused until you answer, and, when your gateway says, how long it waits before the agent carries on without an answer. When the agent asks several questions one after another, the second and later are numbered. The bar above the message box reads Your agent is paused on a question.
- New chat is a compose button at the top of the Chats list, beside the ••• menu, instead of a wide button at the bottom.
- Settings is grouped into sections: Gateways, Connection, Alerts, Appearance & Reading, Privacy & Security, Help & Feedback, and About. Every setting works as before.
- Pocketgate keeps up to four gateways. Gateways you saved before this update all stay, even past four; adding another needs one removed first.
- Removing the gateway you are using opens the next saved gateway instead of signing you out. Removing the last one returns to the start screen.
- Alerts while Pocketgate is closed name a gateway by its saved name, never by its address. The free-text gateway label is now a Name this gateway switch, which is off for a gateway whose name is its address until you rename it.
- The approval's Where line, which showed the gateway's name and address, is now a Gateway line with the saved name only. Approvals never show a gateway's address.
- Two saved gateways can no longer have the same name, or names that only look the same (different capitals, wide letters, or Cyrillic or Greek letters in place of Latin ones). Typing a name or renaming says which gateway already has the name. A pairing code whose suggested name is taken still connects: a new gateway is named by its address until you rename it, and a saved one keeps its name. Gateways saved before this update keep their names and can sign in again under them.

### Fixed
- Demo mode answers what you ask: “What ran in the last hour?” and “What can you do on this computer?” get their own replies instead of the disk cleanup, and a question with no scripted answer says its disk run is a sample.
- Demo mode shows the same disk use in the chat and on Status & stats, before and after the cleanup, and the backup chat is dated from today instead of November 28.
- A table wider than its bubble now fits it when its words do, wrapping cells between words, so a last column is no longer cut off. A table whose words can't fit, such as one with many columns or long paths, still scrolls sideways, and no heading or word is split in two.
- The welcome screen on iPad and other wide windows is one centered column instead of a phone layout stretched edge to edge.
- Tapping an approval alert from a gateway you have since switched away from asks to switch back before opening the chat, instead of looking for that chat on the gateway in use.
- Opening Pocketgate before unlocking your device since it restarted no longer shows the start screen as if nothing were saved. It now asks you to unlock the device and loads your gateways when you come back, and nothing can be saved until it has, so connecting or trying the demo can no longer replace your saved gateways.
- Answering a question with several parts sends every answer on dashboard gateways that ask them together. Before, only the first answer reached your agent. Hermes 1.0 gateway sessions ask several questions one at a time instead, and each one is answered on its own card.
- Picking several choices on a pick-any question now reaches your agent as separate choices. Before, they arrived joined into one line, which the agent read as a single answer.

## [1.2.0] - 2026-12-12

### Availability
- iPhone and iPad: on the App Store since December 12, 2026. This is the first update after 1.0.0, so it also includes everything in 1.1.0 below.
- Android: these changes arrived in 1.3.1.

### Added
- Rate Pocketgate from Settings on iPhone and iPad. After a few good days of use, Pocketgate may ask once for a store rating, never during a run or while something waits on you.
- See when another chat needs you from inside any chat, and open it with one tap from a sheet of active chats. Pocketgate checks what is running every 25 seconds while it is open.
- See how full a chat's context is and the gateway's cache hit rate, from Context in the + menu. A line appears under the chat's header when context runs low. Needs a gateway that reports these figures.
- See why your agent is quiet during a run: rate limited, retrying, compacting or thinking, in a line under the reply. Needs a dashboard gateway.
- Chat rows show the newest message instead of the first one you sent.
- The app icon shows a badge with how many approvals and questions wait on you, and each chat's alerts stack together in Notification Center. If you allowed alerts before this version, turn on Badges for Pocketgate in iOS Settings.
- A notice on the Chats list and in Settings when Hermes or the Pocketgate plugin on your gateway is out of date, with the command that updates the plugin.
- Works with Hermes 1.0's default dashboard setup (gateway sessions): approvals and questions show and can be answered, including when you open a waiting chat from an alert, and the connection check says when the dashboard cannot reach its Hermes gateway.
- Mark a chat Done to move it out of the way until something new happens in it, or mute its alerts for 1 hour, 8 hours or until morning. A muted chat still shows under Needs you, and its alert arrives when the mute ends if it is still waiting. Mute needs Pocketgate plugin 1.1.1 on your gateway.
- Type while your agent works: Queue sends your message when the turn ends, and Steer adds it to the running turn without stopping it (dashboard gateways). Take back a queued message with its ✕. Stop puts queued messages back in the message box.
- Type / for your gateway's commands, your own first. Pocketgate shows only commands your gateway runs for a phone, and never one that approves: approving stays a press and hold. Dashboard gateways.
- See tables in replies as grids that scroll sideways, and copy a table into a spreadsheet with Copy table.
- See checklists in replies as checkboxes.
- Choose reply text size, line spacing and a true-black dark mode under Settings > Reading.
- Hear a reply read aloud with your device's own voice: tap Read under it. Code and tables are named, not read out.
- Search models, star favorites, and choose how hard the agent thinks for each chat, from 1.2's redesigned model sheet. Needs a dashboard gateway that reports reasoning levels.
- Open Chat options from the + menu: model, thinking, share and export in one sheet.
- See a line under the chat header when your gateway no longer offers the chat's model, with a shortcut to pick another.
- Export a chat as a Markdown file from Chat options. On a dashboard gateway, export the full record Hermes keeps as JSON, after a warning that it holds every command's output.
- See the agent's task list pinned above the message box while it works, with how many steps are done.
- Type @ to pick a file or folder from the chat's own folder. Pocketgate never lists anything outside it.
- See how your gateway handles risky commands (asks first, smart checks, or never asks) in Chat options. Pocketgate shows the setting and never changes it.
- Edit a message and resend it: tap Edit under your newest message, or long-press any message. By default the edit goes to a new chat that keeps everything before it, and the original stays as it was. On Hermes 1.0 or later you can instead replace the chat from that message on, after a confirm.
- See what changed after each update, once, and again any time from Settings > What's new.
- Open pages and charts your agent draws (HTML or SVG in a reply) full screen, in a sealed view with no scripts, links or network access, so charts drawn in SVG or CSS show and nothing in a page can leave it. A page your agent names shows that name and reopens from the reply. Tap Code to see the source.
- See changes your agent shows or makes as diff cards, file by file with lines added and removed. Under a reply that proposes changes, Go ahead, Ask for changes and Skip put a reply in the message box for you to send; nothing is sent or approved by the tap.
- Open Files from Chat options to see what your agent made in a chat (files it wrote, pages it drew) and browse the chat's folder on your gateway. Markdown reads as Markdown, code as code, pictures as pictures; Save puts a copy in the share sheet. Tap a file path in a reply, such as `src/app.ts`, to open it. Read-only; Pocketgate asks only for paths inside the chat's folder and won't open a folder at the root of the gateway. Needs Hermes 1.0 or later.
- Diagrams and formulas in replies: a ```mermaid block (flowchart, sequence, state, class or entity diagram) becomes a card that draws it read-only when you tap it, and a display formula (`$$ … $$`, `\[ … \]`, ```math or ```katex) is drawn in place. Both are drawn inside the app with no scripts or network. A diagram that is too big or a formula Pocketgate can't draw stays as code or text. Inline `$…$` math stays as text.
- Get "Your agent is done" when a long run finishes, after 5, 15, 30 or 60 minutes, from Settings > Alerts. Off by default; runs you stop yourself never alert, and a muted chat stays quiet. Needs Pocketgate plugin 1.2.0 on your gateway.

### Changed
- Chat rows say Needs you or Working instead of showing a dot.
- The Jump to latest button is easier to tap.
- Paste a code is a full button under Scan QR code on the Add gateway screen. A code that fails to scan now says what was read and suggests pasting it instead.
- The app calls the computer your agent runs on "gateway" everywhere, including the Gateway screen (was Server).
- Replies stream in at an even pace instead of in bursts. Reduce Motion shows each piece as it arrives.
- The connection check recognizes Tailscale addresses and says what to check: Tailscale switched on, the same tailnet, or the gateway's .ts.net name instead of its 100.x address.

### Fixed
- Alerts from chats you start in Pocketgate are no longer skipped: Hermes labels dashboard chats as its terminal app, and plugin 1.1 skipped those as already on screen. Fixed in plugin 1.2.0.

## [1.1.0] - 2026-12-16

### Availability
- iPhone and iPad: these changes arrived in 1.2.0.
- Android: the first Android release, on Google Play.

### Added
- Get an alert when your agent waits for you, even with Pocketgate closed, sent by your own Hermes host through your ntfy topic or Pushover account. Needs the Pocketgate host plugin and the dashboard.
- Rename chats and gateways on Android.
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
