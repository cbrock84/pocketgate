# Store listing (draft)

Draft copy for the App Store and Google Play. Every claim below is checked against the code on PR #1. Open questions are listed under **Unresolved** at the end.

## Shared

- **Name:** Pocketgate
- **Subtitle (App Store, 30 max):** Unofficial Hermes Agent client (30)
- **Category:** Developer Tools (primary), Productivity (secondary)
- **Price:** Free. No in-app purchases, ads, or account.
- **Support URL:** https://github.com/cbrock84/pocketgate/issues
- **Source:** https://github.com/cbrock84/pocketgate (MIT)

## App Store

**Promotional text (170 max):**

> Talk to the Hermes Agent gateway you run, from your phone. Watch each step as it works, and approve commands with a deliberate hold. No account, no tracking.

**Keywords (100 max, comma-separated, no spaces):**

> ai,agent,gateway,self-hosted,shell,approval,assistant,llm,chat,terminal,automation,remote,server

**Description:**

> Pocketgate is a free, open-source client for a Hermes Agent gateway that you run yourself. Point it at your gateway's HTTPS address, enter its key, and chat with your agent from anywhere.
>
> SEE WHAT YOUR AGENT DOES
> Replies stream in as they are written. Each turn's tool calls fold into one steps row you can open to see every command and its output.
>
> APPROVE COMMANDS ON PURPOSE
> When your agent asks to run a command, Pocketgate shows the exact command, where it runs, and what the approval covers. Allowing it takes a short press and hold, so a stray tap can't run anything. Deny is one tap. With VoiceOver on, a single activation allows.
>
> NEVER MISS A REQUEST
> Runs keep going when you leave a chat. A chat that is waiting on you appears under "Needs you" on the Chats list, with a Review button.
>
> PRIVATE BY DESIGN
> There is no Pocketgate account, server, analytics, or relay. The app talks only to the gateway address you enter, and only over HTTPS. Your key is stored in the iOS Keychain.
>
> TRY IT FIRST
> Demo mode runs scripted chats, including a tool call and an approval, with no gateway needed.
>
> WHAT YOU NEED
> A Hermes Agent gateway with its API server enabled, reachable over HTTPS (for example with Tailscale Serve). Setup steps are in the README on GitHub.
>
> Pocketgate is an independent project. It is not affiliated with or endorsed by Nous Research.

## Google Play

**Short description (80 max):**

> Chat with and approve commands for the Hermes Agent gateway you run. (68)

**Full description:** the App Store description above, with "iOS Keychain" replaced by "Android Keystore" and "VoiceOver" by "TalkBack".

## App privacy answers

- **App Store privacy label:** Data Not Collected. Pocketgate sends chat content and the key only to the gateway the person configures, which the developer does not operate or see.
- **Play data safety:** No data collected, no data shared. Data is encrypted in transit (HTTPS only, D4).

## App Review notes

> Pocketgate connects to a self-hosted Hermes Agent gateway, which reviewers won't have. Tap "Try the demo" on the first screen to see the full app with scripted chats, a tool call, and a command approval. No sign-in is needed.

## Screenshots

To make from the web build at the device sizes each store requires, light and dark:

1. Chats list with a chat under "Needs you"
2. A chat with streamed text and an open steps row
3. The approval sheet, "Hold to allow once"
4. The connect checklist
5. Settings

## Unresolved

- **"Hermes" in keywords.** Left out on purpose. App Store guideline 2.3.7 bars other apps' and companies' names in keywords. The subtitle uses "Hermes Agent" to describe what the app connects to, which Chris set. Store review may still question it.
- **Privacy answers.** Accurate by reading the code, not yet confirmed against what a device sends.
- **Age rating.** The agent can show arbitrary text it generates. The questionnaire answer for "user-generated or unrestricted content" needs a decision.
- **Privacy policy URL.** Both stores require one, even for an app that collects nothing. No page exists yet.
- **Category.** Developer Tools is a guess. Productivity is the alternative.
