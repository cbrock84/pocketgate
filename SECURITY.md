# Security policy

Pocketgate holds credentials for an agent that can run shell commands, so security reports get priority.

## Reporting a vulnerability

Please **do not open a public issue**. Email **hello@chrisbrockllc.com** with "Pocketgate security" in the subject, and include:

- what an attacker can do, and what they need first (for example, network position or physical access to an unlocked phone)
- steps to reproduce, and the app version and platform
- the Hermes Agent version, if the server side is involved

We aim to acknowledge reports within 7 days. Please allow 90 days, or until a fix ships, before disclosing publicly. There is no bug bounty.

## In scope

- How the app stores, sends, or leaks credentials (gateway keys, session and refresh tokens, QR pairing payloads)
- Anything that lets a command be approved without the person's deliberate action
- Transport: any path that sends data over cleartext or to a host other than the configured gateway
- `tools/pocketgate-pair.py`

## Out of scope

- Vulnerabilities in Hermes Agent itself: report those to its maintainers.
- A compromised or jailbroken device, or a server the attacker already controls.

## Supported versions

Only the latest release, and the `main` branch, receive fixes.
