<h1><img src="src/app/icon.svg" width="36" alt="" align="top"> Muster</h1>

A local control plane for software team leads. Open it, glance at it, and know who is in, whether the sprint is on track and what needs you.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/today-dark.png">
  <img src="docs/today-light.png" alt="The Today page: who is in, whether the sprint is on track, and what needs the lead">
</picture>

Muster runs on your own computer. It reads Jira Cloud and GitHub (including GitHub Enterprise), keeps everything in local files, and never writes to either service.

## What it does

| Page | Answers |
| --- | --- |
| **Today** | Who is in? Is the sprint on track? What needs me? |
| **Standup** | What did each person finish, and what are they on now? Copies as text for chat. |
| **Presence** | Who is in the office, remote, on vacation or sick? Paint days on a monthly board. |
| **Sprint** | Who has room, who has too much, and what should change? |
| **Team** | Is the team getting faster or slower? Trends for points, task time and review time. |
| **Factory** | What can agents build, fix or review for me, and what do they need me to decide? |
| **A person's page** | How are they doing against their own past, and what should we talk about in our 1:1? |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/team-dark.png">
  <img src="docs/team-light.png" alt="The Team page: trend charts for points per week, time per task and time in review, above a card for each person">
</picture>

The people and tasks in these pictures are invented.

## Quick start

You need [Node.js](https://nodejs.org) 22.13 or newer.

```bash
git clone https://github.com/yotamgabay/muster.git
cd muster
npm install
npm run build
npm start
```

Open <http://localhost:3000>. Muster starts with an invented sample team, so you can look around before connecting anything.

## Connect your own data

Open **Settings** and choose **My own data**. Your data and the sample team are stored separately.

### Jira Cloud

1. Create an [API token](https://id.atlassian.com/manage-profile/security/api-tokens).
2. In **Settings**, enter your Jira address, the email you sign in with, and the token.
3. List the project keys you want to follow, then choose **Check connection**.

### GitHub and GitHub Enterprise

Muster can use the [GitHub CLI](https://cli.github.com) you are already signed in to, so it doesn't need a token of its own.

1. Sign in once:

   ```bash
   gh auth login --hostname github.yourcompany.com
   ```

2. In **Settings**, enter the same host and the repositories to follow, then choose **Check connection**.

This is built for github.com, `*.ghe.com` and self-hosted servers. You can also paste a read-only token instead. If your company uses a VPN, connect to it before you sync.

When both are connected, choose **Sync now** to bring in the work.

### Link your team

In **Team**, choose **Manage team** to add people and link each one to their Jira and GitHub accounts. Muster suggests matches by name.

Work is matched when a pull request's branch, title or description contains the Jira key, such as `ORB-412`.

## The factory

The Factory page turns ideas into reviewed code. Each app is a small program written in [Rein](https://rein-lang.com), which fixes the order of the steps so that no agent can skip one.

| App | What you get |
| --- | --- |
| Plan a feature | A short plan with acceptance criteria |
| Build a feature | A plan, the code and its tests, reviewed and checked for security |
| Fix a bug | A failing test that proves the bug, and the fix |
| Tidy the code, Add missing tests, Write the docs | One focused improvement, through the same review |
| Review a branch | A peer review and a security check |
| Security audit | The worst problems in the whole repository, with fixes |
| Write release notes | What changed since the last tag, and the next version number |
| Make a logo | Four ideas to pick from, then the final files |

How it stays cheap and safe:

- **Light agents do most of the work.** By default Haiku builds and fixes. A strong model plans, reviews and checks security. Every run has a cost limit.
- **You make the product decisions.** A run pauses when it needs one, for as long as you like. What you write under **Direction** reaches every agent.
- **Agents have no shell.** They read and edit files in a separate copy of the repository. Muster itself runs the tests, so an agent can't claim that they passed.
- **Nothing lands without you.** You merge a run or open a pull request for it. Muster never pushes your main branch and never deletes a branch.

Tests run on your computer, including code that an agent just wrote. Use the factory on repositories you trust. The code it reads is sent to Claude through your own Claude Code sign-in, so check that your company allows that.

### Set it up

```bash
cargo install rein --locked     # needs Rust, see https://rustup.rs
claude                          # sign in to Claude Code once
```

Then open **Factory settings** and choose the repository and its commands.

### Add your own app

Create a folder in `rein/` with a `main.rein` and a `package.json`, and it shows up on the Factory page. Copy `rein/tidy` to start, and check it with `rein check rein/your-app`. Steps say who does them:

| In the program | Who does it |
| --- | --- |
| ``delegate(model=`light writer`, ...)`` | An agent: `light` or `strong`, `writer` or `reader` |
| `` `Run the check "tests".` `` | Muster. Also `audit`, `secrets`, `changed` and `history` |
| `askUser(...)` | You |

## Your data

- Everything is stored in `data/`, which git ignores. Set `MUSTER_DATA_DIR` to keep it elsewhere.
- The files hold your tokens, 1:1 notes and people's sick days. They are **not encrypted**, but only your user account can read them.
- Muster has **no login**, so it only listens on your own computer. Don't put it on a network without adding authentication in front of it.

## How the numbers work

| Number | Meaning |
| --- | --- |
| Development time | From the first move into a development status until the pull request opens |
| Review time | From the pull request opening until it merges. Without a linked pull request, Jira's review status is used |
| Task time | From the first move into a development status until done |
| Capacity | Points finished per available day, times the days that person is in during the sprint |
| Trends | One reading a week, each covering the previous four weeks |

Durations are in working days. Weekends, team holidays and the person's own days off don't count.

These numbers describe how work flows, not how good someone is. They can't see harder tasks, mentoring or reviews done for others, so Muster shows how much data is behind them and has no overall score or ranking.

## Development

```bash
npm run dev      # start with live reload
npm run check    # Biome, TypeScript and tests
npm run fix      # format and apply safe lint fixes
```

Built with Next.js, React, TypeScript, Tailwind CSS and Node's built-in SQLite. There is no separate database or chart library.

| Folder | Contents |
| --- | --- |
| `src/app` | Pages, with their server actions beside them |
| `src/components` | Shared interface parts and charts |
| `src/lib` | Metrics, sprint planning, trends and storage |
| `src/lib/sync` | Jira and GitHub clients |
| `src/lib/factory` | Runs, agents, checks and working copies |
| `rein` | The factory's apps |
| `tests` | Unit tests |
