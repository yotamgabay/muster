# Troop design

The rules every page follows. Colours come only from the tokens in `src/app/globals.css`; the hex values below are the ones they hold, light first, then dark.

## Colour

| Token | Light | Dark | Tailwind name | Used for |
| --- | --- | --- | --- | --- |
| `--bg` | #ffffff | #1a1723 | `ground`, `panel` | page and card background |
| `--side` | #f4f2f9 | #13101b | `side`, `sunk` | the top bar, quiet fills |
| `--ink` | #1b1726 | #efecf6 | `ink`, `review`, `side-ink` | text |
| `--mut` | #625c73 | #a9a2bb | `dim`, `side-dim` | secondary text, labels |
| `--line` | #e5e1ee | #302a3e | `line` | hairline borders |
| `--acc` | #6235d9 | #ab8fff | `brand` | primary buttons, active tab, focus ring |
| `--on` | #ffffff | #17131f | `on-brand` | text on `acc` |
| `--sel` | #eee8fd | #2e254a | `side-raised`, `sel` | selected rows, pressed top bar items |
| `--warn` | #a84300 | #ffb07a | `accent`, `spark` | warnings, failures, the recording and heads-up dots |
| `--wbg` | #fdeee2 | #3b2618 | `warn-soft`, `bad-soft`, `blocked-soft` | tint behind a warning or a blocked row |
| `--ok` | #0c6b6b | #72d3c8 | `good-soft` (`--ok` at 14%, on `--bg`) | done, good |
| `--track` | #e5e1ee | #383148 | `track` | empty part of a bar |
| `--chap` | #e9e5f2 | #252031 | `chap` | inactive topic on the timeline |

`on-spark` maps to `--bg`. The presence colours (`office`, `remote`, `vacation`, `sick`, `other`) and avatar colours are kept as they were: see `src/lib/palette.ts`.

Colours change with `light-dark()`, so a chosen theme and the computer's setting both work without `dark:` classes.

## Type

- Font: IBM Plex Sans, with IBM Plex Sans Hebrew for Hebrew (`--font-plex`, `--font-plex-he`). Weights 400, 500 and 600 only; `font-bold` and `font-extrabold` both resolve to 600.
- Sizes: item title 30px; meeting title 24px; page title 20px, semibold, tight; panel title 18px, semibold (`headingClass`); section heading 18px, semibold; body 15px with 1.5 line height; secondary text 14px; labels and table headers 13px, medium, dim (`labelClass`). The smallest text is 13px.
- Big figures are semibold (`figureClass`). Names and user words keep their case; labels are not uppercased.
- `tabular-nums` everywhere so numbers line up.
- Active in-page tab: 3px `brand` underline, semibold ink.
- Ask windows: a `side` band on top holds the box; the close button sits in it.
- Names and meeting titles are wrapped in `<bdi>` so Hebrew and English sit correctly.

Avatar colours come from `avatarColor` in `src/lib/palette.ts`: six fixed dark teal, blue, violet, plum, brown and green tones that take white letters. The first six members added each have their own tone, in order; later ones keep the name-based colour. Replay lanes give each voice its own of 12 tones (`voiceColors`).

## Shape

- Buttons: 8px radius (`rounded-lg`), at least 44px tall (`min-h-11`), 1px border. The primary one is filled with `brand`; one primary button per view.
- Chips: 36px high (`h-9`), fully rounded. The selected chip is `ink` with `ground` text.
- Rows: 10px radius; hover is half-strength `sel` (`hover:bg-sel/50`), selected is full `sel`.
- Panels, folds, empty states and table boxes: 10px radius with a 1px `line` border. No card shadows and no gradients; depth comes from the border and the tone of the fill.
- A box with a coloured top edge always has square corners. The owner dislikes a coloured edge bending round a corner.
- Lists and tables use hairline rows (`divide-line`) rather than big cards.
- Today is one table, grouped by person in name order: Person, Ticket, Status and Days. Each person's rows follow, blocked first. A blocked row is tinted `wbg`, with no side stripe. Presence is a small badge on the avatar. Today has no number cards.
- Days is a bar of five segments with the figure beside it. Slow is a word in the flag column, not a colour alone.
- Today's right column (290px on large screens) holds the sprint's days left with its burndown, then Away.
- On a phone Today is one column, and the table scrolls inside its own box if it must. 44px buttons may wrap in flex rows; that is accepted.

## Show, do not tell

- No explaining sentences and no repeated labels. A page shows its figures, not a paragraph about them.
- How a number is measured sits behind the small "i" mark (`Info` in `ui.tsx`), a popover that opens on click.
- Lead with a few large numbers with arrows (▲ slower or more, ▼ faster or less, ＝ the same), then charts, avatars and colour.
- A person's row is one line. Sample size stays visible as a short figure ("12 PRs"); a figure from too few samples gets a "Too few" chip.

## Shell

- Top bar: 56px tall from 1024px, full width, background `side`, sticky on large screens. It is the only navigation.
- Order from left to right: the `troop.` wordmark (22px, semibold), the five tabs (Today, Presence, Reviews, Meetings, Team), then at the right: the recording pill (only while recording), the update notice (only when one is out), the Ask Shlomi box, the Settings gear and the theme switch.
- Tabs are text only. The active tab is white with a 3px `brand` line under it.
- Below 1024px the tabs drop to their own row under the wordmark and share the width; the tab row scrolls sideways if it must.
- Settings is a gear icon (36px); the theme switch is three icons: sun, moon, and a half-filled circle for Auto.
- Main area: content is centred and at most 1392px wide. The demo notice sits below the page title, 16px above and below.

## Page header

- No bar of its own: the page title (20px, semibold) sits at the top of the page, with the actions on the right. A short dim subtitle sits beside the title.

## Focus and motion

- Focus ring: 2px `acc` outline. Inside the top bar it is `ink`.
- Dialogs and drawers fade or slide in, and only when reduced motion is not requested.

## Ask Shlomi box and command palette

- The top bar holds the Ask Shlomi box: his face, the words "Ask Shlomi", and "Ctrl K" at the right on wide screens. Clicking it, or pressing Ctrl+K or Cmd+K, opens the palette dialog titled "Ask Shlomi". Ctrl+K toggles it when it is already open.
- A `warn` dot on his face means a note. Clicking the face opens it as a card under the box. He is always awake; while a meeting is recorded he shows no notes.
- The dialog is a search field and a list that moves with the arrow keys, Home and End. Enter or a click opens the chosen item.
- Items, in order: Ask Shlomi (so Enter on an empty box opens Ask), start a standup, a new recording (or "Go to recording" while one runs), every page, every team member, every meeting.
- Tickets are items too, only once something is typed. An unfinished ticket matches by key or title; a finished one only by its full key. The hint is owner and status; they open in Jira in a new tab. An exact key is listed first.
- A Jira key printed on Today, Standup and 1:1 points is a link to its ticket, in a new tab.
- Typing filters by every word, ignoring case, in the label and the hint. At most 50 items show.
- When nothing matches, the one option left is "Ask Shlomi". Choosing it opens Ask Shlomi with the typed text in the box.

## Rules that do not change

- Pages do not rank or score people.
- Statistics show their sample size.
- Recordings never leave the computer.
- Nothing is started on its own: "New recording" from the palette only focuses the Record button.
