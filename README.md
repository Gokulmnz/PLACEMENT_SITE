# PrepForge MVP

Single-page DSA + interview prep app based on your provided master prompt.

## What Is Included

- Auth-style entry (local demo login) and 3-step onboarding
- Dashboard with:
  - daily mission progress
  - streak banner with warning window
  - heatmap calendar
  - revision due list
  - progress donut
  - LeetCode bridge
- DSA sheet with 19 topics
  - topic sidebar progress
  - sessions panel with embedded YouTube player
  - watch progress auto-save every 10 seconds (while playing)
  - mark watched and notes actions
  - problem status cycle: unseen -> attempted -> solved -> revised
  - confidence stars and external links
  - AI explain modal
- Interview prep modules
  - status cycle: unseen -> read -> understood -> can_explain
  - confidence stars, links, quick notes, revision indicator
- Notes center
  - search, type/topic filters, pin/unpin, grid/list toggle
  - drag/drop file note capture
  - notes drawer for per-problem/per-session notes
- Gamification
  - XP actions, levels, streak updates, badge unlocking
- PWA shell
  - `manifest.webmanifest`
  - `sw.js` caching app shell for offline load

## Run

You can open `index.html` directly in a browser.

For full service worker behavior, serve with a local static server from this folder. Example:

```powershell
npx serve .
```

Then open the URL shown in terminal.

## Data and Persistence

- Current MVP persists to `localStorage` key: `prepforge_state_v1`.
- The app architecture is ready for Supabase wiring if you want the next step.

## Next Suggested Upgrade

1. Add real Supabase auth and row-level data persistence.
2. Replace AI modal stub with Claude API endpoint.
3. Store uploaded files in Supabase Storage and generate signed URLs.
4. Expand from sample per-topic problem lists to full 455-problem dataset.
