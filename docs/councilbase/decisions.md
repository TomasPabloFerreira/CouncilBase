# CouncilBase project decisions

CouncilBase retains T3 Code’s source history and MIT notice. Review threads reuse the T3 layout and orchestration. The review skill adapts the MIT-licensed tstack council.

GitHub authorization belongs to each developer’s local gh session. Supabase handles identity, membership and numeric review coordination. The public Vercel deployment serves the landing page.

Self-hosted checkouts select their Supabase project in an ignored local file. The dev launcher uses that selection for both frontend and server, and the administration launcher scopes the Supabase MCP endpoint to the same reference. GitHub OAuth client secrets stay in Supabase.

On macOS the public site can open an installed launcher bound to a particular local checkout. First-time project setup and GitHub consent are separate steps.
