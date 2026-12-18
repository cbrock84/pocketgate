# Store listing (draft)

Draft copy for the App Store and Google Play. Every claim below is checked against the code on PR #1. Open questions are listed under **Unresolved** at the end.

## Shared

- **Name (App Store):** Pocketgate: AI Agent Client (chosen by Chris 2026-11-30; "Pocketgate" alone was taken). The app and its home-screen label stay Pocketgate.
- **Subtitle (App Store, 30 max):** Unofficial Hermes Agent client (30)
- **Category:** Developer Tools (primary), Productivity (secondary)
- **Price:** Free. No in-app purchases, ads, or account.
- **Support URL:** https://chrisbrockllc.com/support/pocketgate
- **Privacy policy URL:** https://chrisbrockllc.com/privacy/pocketgate
- **Source:** https://github.com/cbrock84/pocketgate (MIT)

## App Store

**Promotional text (170 max):**

> Talk to the Hermes Agent gateway you run, from your phone. Watch each step as it works, and approve commands with a deliberate hold. No account, no tracking.

**Keywords (100 max, comma-separated, no spaces):**

> ai,agent,gateway,self-hosted,shell,approval,assistant,llm,chat,terminal,automation,remote,server

**Description:**

> Pocketgate is a free, open-source client for a Hermes Agent gateway that you run yourself. Scan the code your server shows, or enter its HTTPS address, and talk to your agent from anywhere.
>
> SEE WHAT YOUR AGENT DOES
> Replies stream in as they are written. Each turn's tool calls fold into one steps row you can open to see every command and its output.
>
> APPROVE COMMANDS ON PURPOSE
> When your agent asks to run a command, Pocketgate shows the exact command, where it runs, and what the approval covers. Allowing it takes a short press and hold, so a stray tap can't run anything. Deny is one tap. With VoiceOver on, a single activation allows.
>
> NEVER MISS A REQUEST
> Runs keep going when you leave a chat. A chat that is waiting on you appears under "Needs you" on the Chats list, with a Review button. Questions from your agent are answered right in the chat.
>
> ATTACH, DICTATE, SWITCH MODELS
> Attach photos and files, dictate with on-device speech recognition, and change the model for a single chat. Save more than one gateway and switch between them.
>
> PRIVATE BY DESIGN
> There is no Pocketgate account, server, analytics, or relay. The app talks only to the gateway address you enter, and only over HTTPS. Your sign-in is stored in the iOS Keychain.
>
> TRY IT FIRST
> Demo mode runs scripted chats, including a tool call and an approval, with no gateway needed.
>
> WHAT YOU NEED
> A Hermes Agent dashboard or gateway API server that you run, reachable over HTTPS (for example with Tailscale Serve). Setup steps are in the README on GitHub.
>
> An official app from Nous Research exists. Pocketgate is independent: it is not affiliated with or endorsed by Nous Research.

## Google Play

**Short description (80 max):**

> Chat with and approve commands for the Hermes Agent gateway you run. (68)

**Full description:** the App Store description above, with "iOS Keychain" replaced by "Android Keystore" and "VoiceOver" by "TalkBack".

## App privacy answers

- **App Store privacy label:** Data Not Collected. Pocketgate sends chat content and the key only to the gateway the person configures, which the developer does not operate or see.
- **Play data safety:** No data collected, no data shared. Data is encrypted in transit (HTTPS only, D4).

## App Review notes

> Pocketgate connects to a self-hosted Hermes Agent gateway, which reviewers won't have. Tap "Try the demo" on the first screen. No sign-in is needed, and demo mode shows every feature:
>
> 1. Start a new chat and send any message. The agent runs a tool and then asks to run a command: this is the approval sheet. Hold "Allow once", or tap Deny. The sheet can be dragged down to read the chat; "Review" brings it back.
> 2. Send a second message. The agent asks a question with three choices; tap one.
> 3. Send a third message. The agent runs four tool steps, shown as one chip that opens, and replies with a script in a code block.
> 4. The chat list has three sample chats. Search finds them by title or text, and swiping a row left shows Rename and Delete.
> 5. Tap + beside the message box for Photo, File, Change model and Share chat. An attached file is named back and never leaves the device in demo mode.
> 6. The microphone button (shown when the message box is empty) dictates into the message box. Speech is recognized on the device; audio is not sent anywhere.
>
> The app has no account, no server of its own, and no analytics. Chat content goes only to the gateway address the person enters, which they operate; the developer never receives it. It is not shared with any third-party AI service by the app (5.1.2).
> Microphone and Speech Recognition are used only for dictation. Photos are read only through the system photo picker. The camera is used only to scan a QR code that connects the app to the person's server.

## Age rating answers

Chosen 2026-12-01 (decision card): AI chatbot capability Yes; unrestricted web access No (the app has no browser); user-generated content No; mature themes Infrequent, because agent output is unfiltered text from the person's own model. Apple computes the rating from these.

Entered in App Store Connect 2026-12-01; calculated rating 13+. Apple's form had no AI chatbot question. Set to Infrequent: profanity or crude humor, horror/fear themes, alcohol/tobacco/drug references, mature or suggestive themes. Everything else None or No.

## Screenshots

Current set (re-rendered 2026-12-02 from the PR 6 branch, commit 8e1705c) is committed in `store/app-store/`, rendered from the web build in demo mode, light and dark, by `tools/store-screens/render.cjs`:

- `ios-6.3/` at 1206 × 2622, the size App Store Connect now asks for in its single "iPhone with Dynamic Island" slot; same five shots
- `ios-6.9/` at 1320 × 2868 (6.9" display): 1 Needs you, 2 chat with an open steps row, 3 approval sheet, 4 a multi-step turn ending in a script, 5 connect
- `ipad-13/` at 2064 × 2752 (App Store 13" iPad), two-pane layout: shots 2 to 5 (on iPad the Needs you list shows beside the approval sheet, so shot 1 is folded into shot 3)

The web build needs `react-dom` and `react-native-web` installed temporarily and a localStorage stand-in for `src/platform/profileStore.ts`, because expo-secure-store has no web implementation; neither is committed. These are web renders of the real screens, not captures from a device; fonts and the status bar differ slightly from an iPhone.

## Unresolved

- **Entered in App Store Connect 2026-12-01:** promotional text, description and keywords (saved on version 1.0), and the App Privacy answer "Data Not Collected" (published 2026-12-01 on the owner's instruction). Screenshots and review notes are not entered.

- **"Hermes" in keywords.** Left out on purpose. App Store guideline 2.3.7 bars other apps' and companies' names in keywords. The subtitle uses "Hermes Agent" to describe what the app connects to, which Chris set. Store review may still question it.
- **Privacy answers.** Accurate by reading the code, not yet confirmed against what a device sends.
- **EU trader status.** Settled 2026-12-01: App Store Connect shows the developer identified as a trader for this app.
- **China mainland.** Settled 2026-12-01: Chris chose to exclude it. Availability is set to 174 countries or regions without China mainland, which avoids the Security Assessment and AI content filings.
- **Price.** Settled 2026-12-01: Free in all countries. Privacy and support URLs are entered in App Store Connect.
- **iPad screenshots.** Made 2026-12-01 from the web build (`ipad-13/`). Same caveat as the phone set: retake from a device build if time allows.
- **Privacy policy URL.** Drafted at https://chrisbrockllc.com/privacy/pocketgate (support: /support/pocketgate) in cbrock84/chrisbrockllc-com PR 19; live once deployed. Chris chose on 2026-12-01 to wait for that site, so submission waits on it. Not reviewed by a lawyer.
- **Category.** Developer Tools is a guess. Productivity is the alternative.
- **Screenshots come from the web build, not a device.** They show the same screens but no system status bar. Retake them from the TestFlight build before submitting.

Store set (uploaded 2026-12-02): `store/app-store/captioned/` in the studio frame; social cards in `store/social/`. See D39.
