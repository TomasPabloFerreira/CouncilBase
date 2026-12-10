# CouncilBase

Collaborative council reviews for GitHub pull requests. Developers sign in with GitHub, choose a PR, set the minimum and maximum rounds, and choose review only, a fix on the current PR, or a separate fix PR. The organization owner controls access by GitHub account.

The local worker uses the developer’s ChatGPT and Claude subscriptions. Supabase coordinates membership, claims and review progress. GitHub operations use the local GitHub CLI through the CouncilBase MCP server.

## Source build

The web MVP runs from this checkout with the Node and pnpm versions declared in package.json. The project commands are `pnpm install` and `pnpm dev`. Local prerequisites include GitHub CLI authenticated to the same GitHub account as the browser session, Codex authenticated with ChatGPT, and Claude Code authenticated with a Claude subscription.

The project configuration includes the public Supabase client key. Deployments require the SQL in supabase/migrations and a GitHub OAuth provider configured in Supabase Auth, with the web origin allowed as a redirect URL. The OAuth app callback is https://rutqnjpmgeadahnpliqf.supabase.co/auth/v1/callback.

## Project memory

[Decisions and rollout status](docs/councilbase/decisions.md) record the MVP architecture and deployment dependencies.

## Attribution

CouncilBase derives from [T3 Code](https://github.com/pingdotgg/t3code), distributed under the [MIT license](LICENSE). Its review rounds adapt the [council method in Theo’s tstack](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/council/SKILL.md), also [MIT licensed](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/LICENSE). Upstream trademark terms are preserved in [TRADEMARK.md](TRADEMARK.md).
