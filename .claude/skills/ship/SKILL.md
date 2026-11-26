---
name: ship
description: Use after finishing any piece of work in Hindsight, to check it, record it in the devlog, commit and push. The user wants every change pushed to GitHub as it lands.
---

# Ship a change

1. **Checks**, all must pass:
   ```bash
   npx tsc --noEmit -p . && npx eslint app components lib scripts && node scripts/check-tool-signature.ts
   ```
   UI changes also pass the `ui-check` skill.
2. **Docs**: add a bullet under today's date in `docs/DEVLOG.md` (what changed, the decision and why, anything left open; move resolved items out of "Open"). Update `README.md` when a page, command or setting changes. Add a row to `docs/FEATURES.md` for every new feature or edge case handled (what it does, the screenshot to take, how to reproduce it); it feeds release notes and promo shots. If the row has a screen to show, add an entry to `lib/demo.ts` (a query that finds live examples) and a `[demo]` link to `/demo#<id>` in the row.
3. **Schema**: if `../db/` changed, apply `../db/schema.sql` to the local database and run `../db/install-nightly.sh`. Say in the reply that GitHub doesn't get `../db/` until it moves into the repo.
4. **Scan the diff** before committing; this is a public, personal repo:
   ```bash
   git add -A && git diff --cached | grep -niE "secret|api[_-]?key|token=|password=|BEGIN .*PRIVATE"
   ```
   Also look for work names, internal hostnames and email addresses. Nothing should match except the local `postgres:postgres` default.
5. **Commit and push**: short imperative message, no AI attribution, one logical change per commit.
   ```bash
   git commit -q -m "<what changed>" && git log -1 --format='%ae' && git push -q origin main && git status -sb | head -1
   ```
   The author email printed must be the repo-local personal one; stop and fix it if not. `main...origin/main` with nothing ahead means it landed.
