# Study Coach working rules for all agents

Before writing Next.js code, read the relevant guide in `node_modules/next/dist/docs/`. Heed deprecations and follow the installed CLI's upgrade reminders unless the user declines upgrades. Preserve the Next.js managed blocks in `AGENTS.md`.

## Finish every change through production

Run this checklist automatically whenever you finish a set of changes, unless the user explicitly limits the scope. This project has no GitHub integration with Vercel. A push alone leaves production unchanged.

1. **Check the changes.** Run `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Fix failures before releasing. Use synthetic data for tests.
2. **Commit and sync.** Review the staged diff. This repository is public. Keep real names, schools, email addresses, document IDs, coursework, and secrets out of commits. Preserve other agents' work. Commit the intended changes on `main` or integrate them from your worktree. Run `git pull --rebase origin main` on clean `main`, resolve conflicts, retest any changes, then `git push origin main`. Verify that local and remote commit IDs match.
3. **Check production and the database.** Verify the Vercel account with `vercel whoami` and confirm the linked project and owner with `vercel project inspect`. If the account is wrong, ask the user to run `vercel login`. Use the linked project's production Supabase connection as described in README step 1. Run `supabase db push --db-url "$POSTGRES_URL_NON_POOLING" --dry-run` and review pending migrations. Never print credentials.
4. **Apply migrations in a safe order.** Run the reviewed database push without `--dry-run` for compatible schema changes before deploying code that needs them. For removals, deploy and verify code that no longer uses the old schema first, then apply the cleanup. Split the rollout if needed. Preserve existing data unless deletion was explicitly requested. Avoid applying unrelated changes.
5. **Deploy and verify.** Run `vercel --prod --yes` from the clean, linked project. The CLI uploads the working tree, including uncommitted changes. Verify that the production alias serves the intended commit, the deployment is Ready, and the app responds. After migrations, repeat the database dry run and verify the affected schema.
6. **Report the result.** Include the commit, sync status, checks, production deployment, and database outcome. Say which steps were skipped or blocked and why. Never report an incomplete release as finished.
