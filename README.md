# CouncilBase

[Project website](https://councilbase.vercel.app) · [Source repository](https://github.com/TomasPabloFerreira/CouncilBase)

CouncilBase opens on a shared queue of open and merged GitHub PRs. Taking a review starts a T3 thread with its review ID. The prompter stays available to steer the work. The council uses one to three selected models from local Codex or Claude subscriptions and continues with the models that respond.

Delegates review without tools. A coordinator prepares fixes in an isolated Git worktree. The server evaluates agreement and score dispersion against the selected tolerance and round limits. The queue defaults to 2–10 rounds and accepts 1–20. Reviews can publish findings on the original PR, update the reviewed branch, or open a separate fix PR. An unresolved fix becomes a draft.

## Local setup

Each reviewer runs CouncilBase on their own machine. The team shares one hosted Supabase project. The source build requires Git, Node.js 26.14.0, pnpm 12.26.0, GitHub CLI, and at least one subscription-authenticated Claude Code or Codex CLI. The team administrator needs access to create the Supabase project and a GitHub OAuth App. The website has a [personalized setup guide](https://councilbase.vercel.app/setup/).

### Configure the checkout

```sh
git clone https://github.com/TomasPabloFerreira/CouncilBase.git
cd CouncilBase
pnpm install
pnpm setup:project
```

The setup command asks for the 20-character project reference and the public `sb_publishable_` key from the project's **Settings → API Keys**. It saves them in the ignored file `.councilbase/project.local.json` and displays the dashboard, OAuth callback, local app and MCP URLs. Running it again offers to keep or change the existing selection. Each teammate uses the same project reference and public key in their own checkout.

### Prepare the shared database

The administrator initializes the schema once on a fresh project. The Supabase CLI commands below link this checkout to the selected project and apply the versioned SQL files under [supabase/migrations](supabase/migrations) in order. The project reference in the link command is the same one entered during setup. [Supabase migration guide](https://supabase.com/docs/guides/deployment/database-migrations)

```sh
supabase login
supabase init
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

For administration through MCP, `pnpm mcp:admin claude` or `pnpm mcp:admin codex` opens the selected local client with the Supabase endpoint scoped to this checkout’s project. Supabase authenticates the administrator separately through OAuth. Claude exposes this sign-in under `/mcp`. Codex supports `pnpm mcp:admin codex --login` before the interactive command. The database tools include migration history and schema administration. [Supabase MCP guide](https://supabase.com/docs/guides/ai-tools/mcp)

### Enable GitHub sign-in

In the team’s GitHub OAuth App, the homepage is `http://127.0.0.1:5860` and the authorization callback is `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback`. In Supabase **Authentication → Sign In / Providers → GitHub**, the administrator enables GitHub and saves the OAuth client ID and secret. The secret belongs only in the provider settings. Under **Authentication → URL Configuration**, the Site URL is `http://127.0.0.1:5860` and the additional redirect URL is `http://127.0.0.1:5860/`. Deployments using a different local origin need that origin in the allowlist. [GitHub OAuth App registration](https://github.com/settings/applications/new) · [Supabase GitHub provider guide](https://supabase.com/docs/guides/auth/social-sign-in/auth-github)

### Open the installed app on macOS

After configuring the checkout, `pnpm install:launcher` installs CouncilBase in the current user’s Applications folder. The **Open installed app** link on the public site opens that launcher through `councilbase://open`. GitHub sign-in, local CLI subscriptions and the team’s Supabase setup are prerequisites for a real review.

### Start a review

```sh
gh auth login
pnpm dev
```

The first browser connection uses the pairing URL printed by the dev runner. The default web port is 5860 and the local server port is 13900. Each reviewer signs in to CouncilBase with the same GitHub account as local `gh` and signs in to their selected local model CLI with their subscription. The organization creator grants members access in **Team**. Members can then propose an open or merged PR, take it and select a council.

`pnpm dev` loads the selected project URL and public key into the frontend and server. Browser sessions for configured projects use separate storage keys. A checkout without a local selection retains the existing bundled project and environment defaults. Local application data lives under `~/.councilbase`. Supabase stores team membership, queue metadata, numeric votes and publication references. Diffs and proposed fixes stay on the developer machine or in the GitHub publication.

## Attribution

CouncilBase derives from [T3 Code](https://github.com/pingdotgg/t3code), distributed under the [MIT license](LICENSE). Its review rounds adapt the [council method in Theo’s tstack](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/council/SKILL.md), also [MIT licensed](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/LICENSE). Upstream trademark terms are preserved in [TRADEMARK.md](TRADEMARK.md).
