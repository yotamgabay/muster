# Muster design

The rules every page follows. Colours come only from the tokens in `src/app/globals.css`; the hex values below are the ones they hold.

## Colour

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| ground | #fbfbfa | #101213 | page background |
| panel | #ffffff | #17191a | white surfaces, the header bar |
| sunk | #f2f2f0 | #202324 | quiet fills, the demo notice |
| line | #e7e7e4 | #2c3032 | hairline borders |
| ink | #17191a | #eceeee | text |
| dim | #6f7476 | #9aa0a3 | secondary text, section labels |
| brand | #0f6f68 | #3fb5ab | primary buttons, active tab, focus ring |
| on-brand | #ffffff | #08201e | text on brand |
| accent (warning) | #c2410c | #f08a50 | warnings and failures |
| side | #0e3336 | #0a2628 | sidebar background |
| side-raised | #17464a | #12373a | hovered or pressed sidebar item |
| spark | #f97316 | #f97316 | only small accents, such as the logo dot |

Side ink (#eaf5f3) and side dim (#a9c9c6) are the same in both modes: they sit on the dark sidebar.

Avatar colours come from `avatarColor` in `src/lib/palette.ts`: six fixed dark teal, blue, violet, plum, brown and green tones that take white letters. The first six members added each have their own tone, in order; later ones keep the name-based colour. Replay lanes give each voice its own of 12 tones (`voiceColors`).

## Type

- Font: Geist.
- Base text 13.5px, 1.5 line height, `tabular-nums` everywhere so numbers line up.
- Page title: 15px, semibold, in the header bar.
- Section label: 12px, semibold, dim (`text-xs font-semibold text-dim`).
- Names and meeting titles are wrapped in `<bdi>` so Hebrew and English sit correctly.

## Shape

- Buttons: 8px radius (`rounded-lg`), at least 36px tall.
- Panels, folds and empty states: 10px radius with a 1px `line` border.
- Panels, folds and table boxes use `shadow-card` over `ground`, so they sit a little above the page. Empty states stay flat. Nothing inside a panel gets a second shadow.
- A box with a coloured top edge always has square corners. The owner dislikes a coloured edge bending round a corner.
- Lists and tables use hairline rows (`divide-line`) rather than big cards.
- Today has no number cards. The left column holds Needs attention, then the Team table. Each Needs attention row is one line: an avatar, the title, a short chip, a small bar and an arrow to open it. Needs attention never repeats what another panel on the page says.
- The Team table is Person, Ticket and Time. Presence is a small badge on the avatar.
- Today's right column (300px on large screens) holds the sprint panel only, with its burndown folded under a summary.
- On a phone Today is one column, and the Team table scrolls inside its own box if it must.

## Show, do not tell

- No explaining sentences and no repeated labels. A page shows its figures, not a paragraph about them.
- How a number is measured sits behind the small "i" mark (`Info` in `ui.tsx`), a popover that opens on click.
- Lead with a few large numbers with arrows (▲ slower or more, ▼ faster or less, ＝ the same), then charts, avatars and colour.
- A person's row is one line. Sample size stays visible as a short figure ("12 PRs"); a figure from too few samples gets a "Too few" chip.

## Shell

- Sidebar: 224px wide on large screens, full height, sticky, scrolls on its own. Background `side`.
- Order from top: brand (logo with a spark dot), the "Find or do… Ctrl K" button, the main navigation, then at the bottom the recording badge, Settings and the theme switch.
- Navigation items have a small line icon and a label. The active item is white with teal text (in dark mode: side-ink background with side text).
- Header bar: every page has one 56px white bar with a border below. It holds the title (15px semibold), a short dim subtitle beside it, and the page's main actions on the right. It spans the full width of the main area.
- Main area: content sits left-aligned and is at most 1320px wide. The demo notice sits below the header, 16px above and below.

## Focus and motion

- Focus ring: 2px `brand` outline. Inside the sidebar it is side-ink.
- Dialogs and drawers fade or slide in, and only when reduced motion is not requested.

## Command palette

- Opened by Ctrl+K or Cmd+K, or by the sidebar button. Ctrl+K toggles it when it is already open.
- A dialog titled "Find or do" with a search field and a list that moves with the arrow keys, Home and End. Enter or a click opens the chosen item.
- Items: start a standup, a new recording (or "Go to recording" while one runs), every page, every team member, every meeting.
- Tickets are items too, only once something is typed. An unfinished ticket matches by key or title; a finished one only by its full key. The hint is owner and status; they open in Jira in a new tab. An exact key is listed first.
- A Jira key printed in Needs attention, Standup, 1:1 points and Sprint advice is a link to its ticket, in a new tab.
- Typing filters by every word, ignoring case, in the label and the hint. At most 50 items show.
- No match: "Nothing found".

## Rules that do not change

- Pages do not rank or score people.
- Statistics show their sample size.
- Recordings never leave the computer.
- Nothing is started on its own: "New recording" from the palette only focuses the Record button.
