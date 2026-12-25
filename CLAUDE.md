# Study Coach: working rules for Claude

@AGENTS.md

## When changes are finished: commit, sync, deploy

Every time a set of changes is finished, do all of this without being asked. The work is not done until production runs it.

1. **Check.** `npm run typecheck`, `npm run lint`, `npm test`. If one fails, fix it or stop and say so. Do not deploy a failing tree.
2. **Commit** on `main`, with a message that says what changed.
3. **Sync.** `git pull --rebase origin main`, then `git push origin main`.
4. **Deploy.** `vercel --prod --yes` from this folder, then confirm the deployment shows as Ready.

Report each step's outcome in the final message, including any step that was skipped and why.

### Why each step is its own step

- **Pushing to GitHub does not deploy.** The GitHub repository and the Vercel project belong to different accounts, so there is no Git integration. `vercel --prod` is the only way to production.
- **`vercel --prod` uploads the working tree as it is,** uncommitted changes included. Commit first, so production always matches a commit.

### Before each step

- **Before committing:** this repository is public. No real names, school, email addresses, document ids, coursework or keys. Fixtures and seed data are synthetic. Look at what is staged.
- **Before deploying:** `vercel whoami` must show the account that owns the linked project (`.vercel/project.json`), which is not the GitHub account. If it shows anything else, ask the user to run `! vercel login`.
- **New file in `supabase/migrations/`:** production needs it applied before the code that uses it is deployed (README, step 1). If it has not been applied, say so instead of deploying.
