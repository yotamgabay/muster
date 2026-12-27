# Troop design

The rules every page follows. Colours come only from the tokens in `src/app/globals.css`; the hex values below are the ones they hold.

## Colour

| Token | Light | Dark | Used for |
| --- | --- | --- | --- |
| ground | #f6f5f9 | #120d1f | page background |
| panel | #ffffff | #1b1530 | white surfaces, cards |
| sunk | #f0eff4 | #251e3d | quiet fills, hovered rows, the demo notice |
| line | #e7e4ef | #332b4f | hairline borders |
| ink | #17131f | #eeebf6 | text |
| dim | #6b647d | #a59dbd | secondary text, section labels |
| brand | #5b3cc4 | #a48cf5 | primary buttons, active choices, focus ring |
| on-brand | #ffffff | #1a0f3a | text on brand |
| accent (warning) | #b4500f | #ff9d5c | warnings and failures |
| review | #24124f | #d9d0f5 | review figures |
| side | #24124f | #1c0e3e | the top bar |
| side-raised | #382566 | #2e1d5c | pressed or hovered top bar items, the Ask Shlomi box |
| spark | #ff8a3d | #ff8a3d | only small accents, such as the wordmark dot, and blocked chips |
| on-spark | #2a1200 | #2a1200 | text on spark |
| blocked-soft | #fff3ea | #35220f | the tint of a blocked row |

Side ink (#ffffff) and side dim (#bfb3dd) are the same in both modes: they sit on the purple top bar.

Shadows: `shadow-card` is a soft purple shadow (`--c-shadow` and `--c-shadow-deep`), a little deeper in dark mode. Panels use it; nothing inside a panel gets a second one.

Avatar colours come from `avatarColor` in `src/lib/palette.ts`: six fixed dark teal, blue, violet, plum, brown and green tones that take white letters. The first six members added each have their own tone, in order; later ones keep the name-based colour. Replay lanes give each voice its own of 12 tones (`voiceColors`).

## Type

- Font: Geist.
- Base text 13.5px, 1.5 line height, `tabular-nums` everywhere so numbers line up.
- Page title: 20px, bold, tight.
- Section labels and table headers are 11px uppercase semibold dim (`labelClass`). Big figures are extrabold (`figureClass`). Names and user words keep their case.
- Active in-page tab: `spark` underline, 3px, semibold ink.
- Ask windows: a purple band on top (`bg-side`) holds the box; the close button sits in it.
- Names and meeting titles are wrapped in `<bdi>` so Hebrew and English sit correctly.

## Shape

- Buttons: 8px radius (`rounded-lg`), at least 36px tall.
- Panels, folds and empty states: 10px radius with a 1px `line` border.
- Panels, folds and table boxes use `shadow-card` over `ground`, so they sit a little above the page. Empty states stay flat. Nothing inside a panel gets a second shadow.
- A box with a coloured top edge always has square corners. The owner dislikes a coloured edge bending round a corner.
- Lists and tables use hairline rows (`divide-line`) rather than big cards.
- Today is one table, grouped by person in name order: Person, Ticket, Status and Days. Each person's rows follow, blocked first. A blocked row is tinted `blocked-soft`, with no side stripe. Presence is a small badge on the avatar. Today has no number cards.
- Days is a bar of five segments with the figure beside it. Slow is a word in the flag column, not a colour alone.
- Today's right column (290px on large screens) holds the sprint's days left with its burndown, then Away.
- On a phone Today is one column, and the table scrolls inside its own box if it must.

## Show, do not tell

- No explaining sentences and no repeated labels. A page shows its figures, not a paragraph about them.
- How a number is measured sits behind the small "i" mark (`Info` in `ui.tsx`), a popover that opens on click.
- Lead with a few large numbers with arrows (▲ slower or more, ▼ faster or less, ＝ the same), then charts, avatars and colour.
- A person's row is one line. Sample size stays visible as a short figure ("12 PRs"); a figure from too few samples gets a "Too few" chip.

## Shell

- Top bar: 56px tall from 1024px, full width, background `side`, sticky on large screens. It is the only navigation.
- Order from left to right: the `troop.` wordmark (the dot in `spark`), the six tabs (Today, Presence, Sprint, Reviews, Meetings, Team), then at the right: the recording pill (only while recording), the update notice (only when one is out), the Ask Shlomi box, the Settings gear and the theme switch.
- Tabs are text only. The active tab is white with a 3px `spark` line under it.
- Below 1024px the tabs drop to their own row under the wordmark and share the width; the tab row scrolls sideways if it must.
- Settings is a gear icon (36px); the theme switch is three icons: sun, moon, and a half-filled circle for Auto.
- Main area: content is centred and at most 1392px wide. The demo notice sits below the page title, 16px above and below.

## Page header

- No bar of its own: the page title (20px, bold) sits at the top of the page, with the actions on the right. A short dim subtitle sits beside the title.

## Focus and motion

- Focus ring: 2px `brand` outline. Inside the top bar it is side-ink.
- Dialogs and drawers fade or slide in, and only when reduced motion is not requested.

## Ask Shlomi box and command palette

- The top bar holds the Ask Shlomi box: his face, the words "Ask Shlomi", and "Ctrl K" at the right on wide screens. Clicking it, or pressing Ctrl+K or Cmd+K, opens the palette dialog titled "Ask Shlomi". Ctrl+K toggles it when it is already open.
- A `spark` dot on his face means a note. Clicking the face opens it as a card under the box; muted, he shows asleep, and he is woken from the Ask panel or Settings.
- The dialog is a search field and a list that moves with the arrow keys, Home and End. Enter or a click opens the chosen item.
- Items, in order: Ask Shlomi (so Enter on an empty box opens Ask), start a standup, a new recording (or "Go to recording" while one runs), every page, every team member, every meeting.
- Tickets are items too, only once something is typed. An unfinished ticket matches by key or title; a finished one only by its full key. The hint is owner and status; they open in Jira in a new tab. An exact key is listed first.
- A Jira key printed on Today, Standup, 1:1 points and Sprint advice is a link to its ticket, in a new tab.
- Typing filters by every word, ignoring case, in the label and the hint. At most 50 items show.
- When nothing matches, the one option left is "Ask Shlomi". Choosing it opens Ask Shlomi with the typed text in the box.

## Rules that do not change

- Pages do not rank or score people.
- Statistics show their sample size.
- Recordings never leave the computer.
- Nothing is started on its own: "New recording" from the palette only focuses the Record button.
