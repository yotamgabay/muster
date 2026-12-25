# Muster

A control plane for a software team lead: who is here, how long work takes, and how much the team can take on next sprint.

- **Presence**: paint office, remote, vacation, sick and other leave onto a monthly roll-call board.
- **Flow**: time from "In progress" to pull request, from pull request to merge, and overall, per person and for the team.
- **Sprint planner**: points each person is likely to finish, based on their own history and the days they are actually in.
- **Team**: link each person to their Jira account and GitHub login.

## Run it

Needs Node 22.13 or newer.

```bash
npm install
npm run dev        # http://localhost:3000
```

For everyday use: `npm run build && npm start`.

It opens with an invented sample team. To use your own data, go to **Settings**, switch to your own data, then connect Jira Cloud and GitHub.

## Your data

Everything is stored in `data/`, which git ignores. That includes your API tokens and people's sick days, unencrypted, in files only your user account can read. Muster has **no login**, so it listens on `127.0.0.1` only. Don't expose it to a network without putting authentication in front of it. Set `MUSTER_DATA_DIR` to store the data elsewhere.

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
