# CouncilBase

[Project website](https://councilbase.vercel.app) · [Source repository](https://github.com/TomasPabloFerreira/CouncilBase)

CouncilBase opens on a shared queue of open and merged GitHub PRs. Taking a review starts a T3 thread with its review ID. The prompter stays available to steer the work. The council uses one to three selected models from local Codex or Claude subscriptions and continues with the models that respond.

Delegates review without tools. A coordinator prepares fixes in an isolated Git worktree. The server evaluates agreement and score dispersion against the selected tolerance and round limits. The queue defaults to 2–10 rounds and accepts 1–20. Reviews can publish findings on the original PR, update the reviewed branch, or open a separate fix PR. An unresolved fix becomes a draft.

## Local setup

The source build uses the Node and pnpm versions in package.json. The launch commands are `pnpm install` and `pnpm dev`. The default development web port is 5860, with the server on 13900. CouncilBase keeps application state under `~/.councilbase` and disables outgoing analytics by default.

GitHub sign-in uses Supabase identity scopes. Local gh must be installed and authenticated to the same numeric GitHub identity. Organization admins grant membership by GitHub ID. The shared database stores queue metadata, numeric votes and publication references. Diffs, proposed edits and findings stay on the developer machine or the GitHub publication.

Hosting the static website requires only the contents of apps/landing. Running the collaborative app requires the SQL in supabase/migrations, GitHub OAuth enabled in Supabase, and the local web origin allowed for redirects. The bundled project’s GitHub OAuth callback is https://rutqnjpmgeadahnpliqf.supabase.co/auth/v1/callback.

## Attribution

CouncilBase derives from [T3 Code](https://github.com/pingdotgg/t3code), distributed under the [MIT license](LICENSE). Its review rounds adapt the [council method in Theo’s tstack](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/skills/council/SKILL.md), also [MIT licensed](https://github.com/t3dotgg/tstack/blob/1a1d7b076a633d31a33b2f3b984b7f9a9351246d/LICENSE). Upstream trademark terms are preserved in [TRADEMARK.md](TRADEMARK.md).
