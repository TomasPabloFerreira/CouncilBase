# CouncilBase GitHub MCP

CouncilBase runs this local stdio MCP server with Node.js and the authenticated GitHub CLI. Each GitHub operation uses the active developer’s GitHub account. Supabase stores team coordination data separately.

From the repository root, the command is `node tools/council-review-mcp/server.mjs`. An MCP client running in a different working directory needs the absolute path to `server.mjs`.

| Tool | Result |
| --- | --- |
| `gh_status` | Local installation, authentication and GitHub identity |
| `pull_metadata` | Metadata for a single open, merged or closed PR |
| `post_result_link` | Idempotent link to the fix on the original PR |
| `current_user` | Immutable ID and login of the active GitHub account |
| `resolve_user` | Immutable ID and canonical login for a GitHub username |
| `list_pull_requests` | Up to 50 open, merged or closed PRs in a repository, with the optional page number starting at 1 |
| `read_pull_request` | Title, description, refs, commit IDs and unified diff |
| `read_file` | UTF-8 text at a pinned PR head, up to 1 MiB per file |
| `find_publication` | Previously published GitHub URL and ID or SHA for a queue review UUID |
| `publish_review` | GitHub comment review attached to the reviewed head |
| `apply_fix` | A commit directly on the reviewed branch or a separate fix PR targeting it |

Mutations require the reviewed head SHA. GitHub checks the expected parent commit atomically before committing a fix. Fixes use full replacement text and null for deletions, up to 100 paths and 2 MiB total. For an open PR from a fork, the fix targets the contributor’s branch. A merged or closed PR receives its fix in a new PR against the current base branch. Publication requires write access on the chosen destination. Separate fix PRs use a deterministic branch name so interrupted requests can resume.

CouncilBase’s application layer selects tools according to the review mode and organization permissions. A directly configured MCP client acts with the permissions of its local GitHub account. The tools retrieve data and write changes through the GitHub API without checking out branches or executing repository scripts.

A queue worker passes its persistent UUID as `reviewId` on every write. The resulting GitHub review, commit or fix PR carries that identifier and the reviewed SHA. After a lost response, `find_publication` recovers the URL from GitHub even when the source PR has advanced. The shared queue grants an exclusive lease and the local bridge serializes publication for a given UUID. The agent uses thread-bound review tools. Privileged GitHub operations run in the local bridge using the developer’s gh credential store and the server’s hydrated PATH.
