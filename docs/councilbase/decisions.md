# CouncilBase project memory

## 2026-12-10 · Initial MVP

CouncilBase starts from pingdotgg/t3code commit 37abfb406b3b680c3a5e0d2da5c0c6c0cd7353d3. GitHub already associated the maintainer’s account with another T3 Code fork, so CouncilBase uses an independent public repository with the upstream source history. The original MIT notice is preserved.

The initial surface is the local web client. Opening the app displays review work. Mobile clients and native distributions still use inherited infrastructure. The MVP runs from a source checkout.

The council adapts tstack’s independent review and critique process. Claude Code and Codex use their local subscription logins. Each round has a proposal and independent votes from both participants. A unanimous vote after the minimum round count permits publication. Reaching the cap without agreement marks the review exhausted. The SQL enforces bounds of 1–20 rounds.

GitHub access is local, through a stdio MCP server backed by gh. The server verifies that the active gh account matches the browser’s Supabase GitHub identity. Reviews pin the commit SHA. The organization owner grants or revokes access by immutable GitHub user ID.

Supabase project rutqnjpmgeadahnpliqf coordinates organization membership, review metadata, expiring leases, round summaries and votes. The developer machine retains the approved publication payload for recovery. A worker recovering an interrupted publication needs the original machine’s outbox.

Initial deployment inspection confirmed the project MCP connection and retrieved the publishable key. GitHub OAuth was disabled and the organization table had not been deployed. The migration is versioned for deployment. No hosted migration was run.

The default source launch serves CouncilBase and its review API on loopback in one process. It starts independently of the upstream coding server and its SQLite databases. Repository Actions are disabled at bootstrap because the inherited workflows include T3 Code release automation.

Manual browser verification on loopback reached the CouncilBase GitHub sign-in screen and confirmed the review API requires a bearer token. The authenticated end-to-end review depends on the hosted schema and OAuth provider.
