# Troop redesign (approved by the owner, 27 Dec)

The app is renamed from Muster to **Troop**. The target look is `today.html` (picture: `today.png`).

## Look
- Deep purple `#24124f` top bar, tangerine `#ff8a3d` as the one accent (active tab, blocked, today).
- Purple `#5b3cc4` for data, soft `#f6f5f9` page, white cards, 10px corners, a soft purple shadow.
- A crisp work tool, not a drawing: no slogans, no speech bubbles, no large mascot.
- No coloured stripes on rounded corners.
- Wordmark: `troop.` with a tangerine dot.

## Keep
- Every wording change made so far: little text, no explaining sentences, never story points.
- Every feature. No ranking or scoring of people; people in name order.
- Light and dark themes, both readable.
- Existing data, settings and the Update button must keep working for installed copies.
  Do not rename the data folder, environment variables, release files or the repository.

## Layout changes
- The sidebar becomes a top bar: wordmark, tabs, Ask Shlomi box (Ctrl K) with his face.
  Settings and the theme switch stay reachable from it.
- Today is one table by person (ticket, status, days bar), blocked rows tinted,
  with the sprint and who is away at the side. Actions Today has now stay.
- Shlomi lives in the Ask box; his notes show there instead of floating over the page.
