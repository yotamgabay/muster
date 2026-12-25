# Muster

A control plane for a software team lead: who is here, how long work takes, and how much the team can take on next sprint.

- **Today**: who is in, whether the sprint is on track, and the few things that need you.
- **Standup**: what each person finished and is doing since the last working day, ready to paste into chat.
- **Presence**: paint office, remote, vacation, sick and other leave onto a monthly board.
- **Sprint**: who has room and who has too much, based on each person's own history and the days they are in.
- **Team**: a page per person with current work, delivery times and private 1:1 notes.

## Run it

Needs Node 22.13 or newer.

```bash
npm install
npm run dev        # http://localhost:3000
```

For everyday use: `npm run build && npm start`.

It opens with an invented sample team. To use your own data, go to **Settings**, switch to your own data, then connect Jira Cloud and GitHub.

### GitHub Enterprise

Muster can use the [GitHub CLI](https://cli.github.com) already signed in on your computer, so it needs no token of its own. Sign in once, then choose the same host in Settings:

```bash
gh auth login --hostname github.yourcompany.com
```

It works with github.com, `*.ghe.com` and self-hosted servers. If your company uses a VPN, connect to it before you sync.

## Your data

Everything is stored in `data/`, which git ignores. That includes your API tokens and people's sick days, unencrypted, in files only your user account can read. Muster has **no login**, so it listens on `127.0.0.1` only. Don't expose it to a network without putting authentication in front of it. Set `MUSTER_DATA_DIR` to store the data elsewhere.

1:1 notes and GitHub logins live in the same files.

Muster only reads from Jira and GitHub. It never writes to them.

## How the numbers work

- Durations are in working days: weekends, team holidays and the person's own days off don't count.
- **Dev**: first move into a development status until the pull request opens.
- **Review**: pull request opened until merged.
- **Cycle**: first move into a development status until done.
- Pull requests are matched to Jira issues by key (such as `ORB-412`) in the branch, title or description. Without a match, Jira's review status is used instead.
- **Capacity**: finished points per available day over the history window, times available days in the sprint. The low and high ends come from two-week swings in that person's own history.

The numbers describe how work flows. They can't see harder tasks, mentoring or code review for others, so there is no overall score or ranking of people.

## Develop

```bash
npm run typecheck
npm test
```
