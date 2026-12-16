# Words Pocketgate uses

One word for each thing, in the app, on the site and in store copy (D81).
`pnpm check:ui` fails when a banned word appears in text people read
(`src/core/sourceRules.ts`). That check reads string literals and JSX text,
not comments or code.

| Say | Means | Don't say |
| --- | --- | --- |
| **Chat** | One conversation with your agent. Hermes calls it a session. | session, thread, conversation (in labels) |
| **Agent** | What you talk to: your Hermes Agent, and each of its profiles as listed on the Agents screen (Chats menu), each with its own ongoing chat (1.4, D149, D150). | bot, assistant, persona |
| **Gateway** | The computer running Hermes, and the address Pocketgate connects to. Settings has a Gateway section with its stats, usage, jobs, providers, models, skills, connectors and logs (D143). | server, host, instance, box |
| **Needs you** | A chat waiting on your answer or approval. | needs input, blocked, pending |
| **Working** | A chat whose agent is running now. | live, busy, running (in labels) |
| **Approval** | A command the agent may run only after you hold Allow. | permission, request |
| **Task** | An item on the Hermes Kanban board (1.4). | job (for a Kanban item), routine |
| **Scheduled job** | Work Hermes runs on a schedule; the Gateway screen lists them (1.4, D142). | cron, routine, automation (in labels) |
| **Inbox** | The Chats filter that shows scheduled jobs' results, each named by its job; Reply on one starts a new chat with the result quoted (1.4, D145). | cron results, job chats, notifications |
| **Project** | The Chats filter that shows one working folder's recent chats, picked from the folders the list rows name (1.3, D118). "Folder not known" holds chats whose row named none. | workspace, folder group |
| **All gateways** | The Chats list showing every saved gateway's chats together, each row marked with its gateway (1.3, D123). The gateway name at the top picks All gateways or one. | all hosts, everywhere, combined |
| **Step** | One thing the agent did in a chat, such as running a command or reading a file: one tool call. Chat rows and the chat's steps chip count them (1.3, D117). | tool call, action (in labels) |
| **Shrink** | Make a waiting approval or question card small, to read the chat behind it. The pill it leaves ("Approval waiting", "Question waiting") only brings the card back (1.4, D146). | minimize, collapse |
| **Files** | What your agent made (1.2). | artifacts, library |
| **Starting instruction** | What a gateway's new chats are told at their start, set in Settings, New chats; each chat keeps its own copy and shows it in a note at its top (1.4, D148). | system prompt, personality, preset |

Allowed phrases that keep the banned words: "API server" (Hermes's own name for
its Basic mode), "no Pocketgate server", "ntfy server", "speech server", and
"host name" in address errors.

Profiles appear as "agents" by name (D149: owner card pending, built on its
recommendation, Agent). Settings still says "Profiles" for the read-only roster
of a gateway's configuration (D116). Hermes's wire title for a profile's ongoing
chat is the one place the banned word appears in code, as a whole literal that
is never shown (D150).
