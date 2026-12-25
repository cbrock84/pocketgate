# Pocketgate on Google Play: listing and form answers

Source of truth for the Play Console entries. Mirrors the iOS answers in pocketgate docs/store-listing.md.

## App
- App name (30 max): Pocketgate: AI Agent Client (27)
- Package: com.chrisbrockllc.pocketgate
- Free app, no ads, no in-app purchases
- Category: Tools. Tags: none required
- Contact email: hello@chrisbrockllc.com. Website: https://chrisbrockllc.com/pocketgate
- Privacy policy: https://chrisbrockllc.com/privacy/pocketgate

## Short description (80 max; no closing period on a single sentence)
Chat with and approve commands for the Hermes Agent gateway you run (67)

## Full description (4000 max)
Pocketgate is a free, open-source client for a Hermes Agent gateway that you run yourself. Paste the code your server shows, or enter its HTTPS address, and talk to your agent from anywhere.

SEE WHAT YOUR AGENT DOES
Replies stream in as they are written. Each turn's tool calls fold into one steps row you can open to see every command and its output.

APPROVE COMMANDS ON PURPOSE
When your agent asks to run a command, Pocketgate shows the exact command, where it runs, and what the approval covers. Allowing it takes a short press and hold, so a stray tap can't run anything. Deny is one tap. With TalkBack on, a single activation allows.

NEVER MISS A REQUEST
Runs keep going when you leave a chat. A chat that is waiting on you appears under "Needs you" on the Chats list, with a Review button. Questions from your agent are answered right in the chat.

ATTACH, DICTATE, SWITCH MODELS
Attach photos and files, dictate with on-device speech recognition (Android 13 and later), and change the model for a single chat. Save more than one gateway and switch between them.

PRIVATE BY DESIGN
There is no Pocketgate account, server, analytics, or relay. The app talks only to the gateway address you enter, and only over HTTPS. Your sign-in is encrypted with a key held in the Android Keystore.

TRY IT FIRST
Demo mode runs scripted chats, including a tool call and an approval, with no gateway needed.

WHAT YOU NEED
A Hermes Agent dashboard or gateway API server that you run, reachable over HTTPS (for example with Tailscale Serve). Setup steps are in the README on GitHub.

An official app from Nous Research exists. Pocketgate is independent: it is not affiliated with or endorsed by Nous Research.

## Graphics
- Icon 512x512: store/play/icon-512.png (from assets/icon.png)
- Feature graphic 1024x500: store/play/feature-graphic-1024x500.png (from store/social launch card)
- Phone screenshots 1080x2400: store/play/phone-dark-1..4 (web build renders in demo mode, not device captures; the connect shot is left out because it shows the iOS scanner, D63)

## App content answers
- Privacy policy: URL above
- Ads: No
- App access: All or some functionality is restricted. Instructions: "Pocketgate connects to a self-hosted Hermes Agent gateway, which reviewers won't have. Tap 'Try the demo' on the first screen. No sign-in is needed; demo mode runs scripted chats with a tool call, a command approval, a question, and a multi-step script."
- Content rating (IARC): category All Other App Types. Violence, sexuality, gambling, controlled substances: No. Crude language and mature themes: answer as possible, matching App Store Connect's "Infrequent" (agent output is unfiltered text from the person's own model, D66). Users interact or exchange content with other users: No. Shares location: No. Digital purchases: No.
- Target audience: 18 and over only (D66). Not designed for children. Appeals to children: No
- AI-generated content: in-app Report on every reply (D64)
- Data safety: No data collected, no data shared (D66 reading; no SDK sends data since D63). Encrypted in transit: Yes (HTTPS only, D4). Account creation: none, so no deletion URL needed
- Advertising ID: No
- Government app: No. Financial features: None. Health: No. News app: No. COVID: No
- Trader status (EU DSA): account-level, deadline February 2027; held for Chris
