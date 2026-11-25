---
name: ui-check
description: Use after any change to Hindsight's UI (pages, components, CSS, theme), and before saying a UI change works. Loads pages in headless Chrome, screenshots them in light and dark mode and at 400px, and fails on console errors or sideways scrolling.
---

# UI check

1. Make sure the dev server is up: `curl -s -o /dev/null -w "%{http_code}" localhost:3100/` should print 200. If not, start it in the background: `NODE_EXTRA_CA_CERTS=<system CA pem> npx next dev -p 3100`.
2. Run the check on every page the change touches (and `/` when in doubt):
   ```bash
   node scripts/ui-check.mjs --out <scratchpad>/ui /conversations /insights
   ```
   It prints `✓` or `✗` per page, any console errors, and overflow at 400px, then exits non-zero on failure.
3. **Look at the screenshots** (`<page>-light.png`, `-dark.png`, `-mobile.png`) with the Read tool. The script can't see missing colours, clipped text, cramped layout or wrong data.
4. If colours or new classes are missing, the dev server is serving a stale stylesheet: stop it, `rm -rf .next`, `npx next typegen`, start it again, and rerun.

For interactions (clicks, hovers, the ⌘K palette), write a short script in the scratchpad that drives the same Chrome DevTools Protocol calls `scripts/ui-check.mjs` uses (`Page.navigate`, `Runtime.evaluate`, `Input.dispatchKeyEvent` / `Input.insertText` / `Input.dispatchMouseEvent`) and prints what changed.

Don't run anything that calls Claude (Analyse, Refresh proposals, Rebuild) as part of a check: it spends the user's plan. Use a throwaway skill and fake proposal rows when a flow needs one, and delete them afterwards.
