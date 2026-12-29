<h1><img src="src/app/icon.svg" width="36" alt="" align="top"> Troop</h1>

A local control plane for software team leads. Open it, glance at it, and know who is in, whether the sprint is on track and what needs you.

Troop runs on your own computer. It reads Jira Cloud and GitHub (including GitHub Enterprise), and keeps everything in local files. The one thing it writes is a Jira ticket, and only when you press **Create**.

## What it does

| Page | Answers |
| --- | --- |
| **Today** | What needs you (blocked, late review, slow, ready to merge, meeting tasks to check), is the sprint on pace, and what is each person on? Copies as text for an update. |
| **Standup** | What did each person finish, and what are they on now? Copies as text for chat. |
| **Presence** | Who is in the office, remote, on vacation or sick? Paint days on a monthly board. |
| **Reviews** | Which pull requests are open, what is each waiting for? Review figures: how fast is review, who reviews whose work? |
| **Meetings** | Who said what, what was agreed, and what should change? |
| **Team** | Is the team getting faster or slower? Trends for work finished (your estimate field, or ticket counts), ticket time and review time. |
| **A person's page** | How are they doing against their own past, and what should we talk about in our 1:1? |

## Quick start

Download one file from the [latest release](https://github.com/yotamgabay/muster/releases/latest) and start it:

- **Windows:** run `Troop-win-x64-setup.exe`. It is not code signed, so if SmartScreen stops it, choose **More info > Run anyway**.
- **Linux:** mark `Troop-linux-x64.AppImage` as executable (`chmod +x`), then start it. It needs FUSE 2: `sudo apt install libfuse2` (`libfuse2t64` on Ubuntu 24.04 and later).

Troop opens in its own window, with a tray icon. If you used Troop from a folder before, it offers to copy your data from there; the old folder is not changed. Otherwise it starts with an invented sample team, so you can look around before connecting anything. More in [desktop/README.md](desktop/README.md).

### Folder archive

To run Troop in your browser instead, download `muster-win-x64.tar.gz` or `muster-linux-x64.tar.gz` and unpack it where you want Troop to live. Windows 10 and later include `tar`.

- **Windows:** `tar -xzf muster-win-x64.tar.gz`, then double-click `muster\start.cmd`.
- **Linux:** `tar -xzf muster-linux-x64.tar.gz`, then run `./muster/start.sh`.

Files and folders keep the old name, `muster`. Open <http://localhost:4747>.

Troop checks for new releases a few times a day. When one is out, the sidebar shows **Update**; **Settings > Updates** shows the version in use and checks on demand. An update never touches your data, and a new version that does not start brings the previous one back. While it runs, a bar shows each step; if it fails, the notice names the step and the reason, and **Copy details** copies them.

With the folder archive, if you already used Troop from source, copy your `data` folder into the `muster` folder before the first start, so your meetings and connections come with you.

## From source

You need [Node.js](https://nodejs.org) 22.18 or newer.

```bash
git clone https://github.com/yotamgabay/muster.git
cd muster
npm install
npm run build
npm start
```

Updates are for the installed version; a source checkout is updated with `git pull`.

Press Ctrl+K (Cmd+K on a Mac) to open Ask Shlomi: jump to any page, person or meeting, start a standup or a recording, or type a question.

## Connect your own data

Open **Settings** and choose **My own data**. Your data and the sample team are stored separately.

### Jira Cloud

1. Create an [API token](https://id.atlassian.com/manage-profile/security/api-tokens).
2. In **Settings**, enter your Jira address, the email you sign in with, and the token.
3. List the project keys you want to follow, then choose **Save**.

Syncing only reads. To create tickets from a meeting, the token also needs write access (the Create issues permission; `write:jira-work` for a scoped token).

### GitHub and GitHub Enterprise

Troop can use the [GitHub CLI](https://cli.github.com) you are already signed in to, so it doesn't need a token of its own.

1. Sign in once:

   ```bash
   gh auth login --hostname github.yourcompany.com
   ```

2. In **Settings**, enter the same host and the repositories to follow. Choose **Check connection** to try the sign-in, then choose **Save**: checking alone does not keep what you entered.

This is built for github.com, `*.ghe.com` and self-hosted servers. You can also paste a read-only token instead; a fine-grained token also needs read access to pull requests, checks and commit statuses. Without checks the rest is still read. If your company uses a VPN, connect to it before you sync.

When both are connected, choose **Sync now** to bring in the work. After that, **Sync now** on Today refreshes everything you have connected.

### Link your team

In **Team**, choose **Manage team** to add people and link each one to their Jira and GitHub accounts. Troop suggests matches by name.

Give people a group if you lead more than one team, and the text Today copies has a count for each.

Work is matched when a pull request's branch, title or description contains the Jira key, such as `ORB-412`.

## Meetings

Troop records a retro or planning, writes down who said what, and turns it into a summary, a to-do list and suggested changes. It is made for Hebrew meetings with English terms and one microphone in the room.

1. In **Meetings**, choose **New meeting**, say how many people will talk and choose **Record**. Tell them that you are recording. What earlier meetings left open is under **Open items**, so you can go through it together. You can keep using Troop meanwhile, in the same tab.
2. Choose **Finish**. Troop writes the transcript while you talk and shows the latest words at once, so after Finish it usually needs only a few more minutes. An uploaded file takes longer. By default Troop uses the fast words model, which is about 10 times faster than **Accurate** (Whisper, about 30 minutes for an hour of recording on 4 cores, and about 2 GB of free memory). The fast one is **less accurate than Whisper**; to switch, choose **Settings > Meetings > Transcript**. Only the chosen words model is downloaded: Fast is 0.65 GB from github.com, Accurate about 1 GB from huggingface.co. The smaller models for the live words and the voices, about 0.1 GB, always come from huggingface.co. The first transcript has to wait for these downloads, one time only.
3. Give each voice a name. **Listen** plays what they said. Troop keeps voice prints from your recordings, on this computer only. Once you name a voice as a team member or a guest, later meetings suggest the name of a voice that sounds the same; one click confirms or removes it. Deleting a meeting or a team member also removes their prints. **Settings > Meetings** lists the remembered voices and the guests, and deletes them.
4. Choose **Write the summary**. Connect your LiteLLM server under **Settings** first. Any model that writes text will do; it does not need to understand speech.

Choose **With other teams** as the kind for a meeting with product or another lead. Its summary says what the sides agreed on and which questions are still open, instead of what your team should change. While you record one, only points from earlier meetings with other teams are listed. You can change the kind later under **Change this meeting**.

Choose **1:1** and a team member for a one-to-one. Its summary says what was agreed and what to follow up. Its open points are listed only while you record the next 1:1 with that person, never under **Open items**.

Before the next meeting, the **Open items** tab of **Meetings** lists under **For your next meeting** the open tasks and what the last meeting wanted to change. Tick off what has happened.

**Create Jira tasks** on a meeting drafts tickets from its open items. You review and edit every draft, and nothing is created until you press **Create**. An item that has a ticket is not created again. How titles and descriptions are written is under **Settings > Meetings > Jira tasks**.

**Choose a file** takes a recording from your phone, or a finished transcript as JSON, SRT, VTT or TXT.

**Brain**: under **Settings > Connections > Brain**, name a private GitHub repository of your own. After a LiteLLM summary (not for a 1:1), the model proposes short notes on what was decided and learned, each with its quoted line. They wait under **Knowledge > Proposed**, and only a note you **Approve** is written to the repository, as a Markdown file. Pay, sick days, leave, performance, keys and passwords are refused. With a pasted token, it needs **Contents: read and write** on that repository.

**Team words**: click a word the summary or a point gets wrong and type the right one. It is fixed in that meeting, and later meetings use the same spelling. The list is under **Settings > Meetings**.

| What | Where it goes |
| --- | --- |
| The recording | Stays on your computer. Delete it from the meeting when you no longer need it. |
| The transcript | Stays on your computer until you ask for a summary or ask Shlomi a question. Then its text, or the lines the question needs, goes to the LiteLLM server you connected. |
| Team words | Stay on your computer until you ask for a summary. Then the correct spellings go to the LiteLLM server you connected. |
| Drafting Jira tasks | When you ask, the meeting's title and summary, its open items, your instructions, project names and the titles of open tickets go to your language model. |
| Creating Jira tasks | Only the drafts you press Create on go to Jira. |
| Brain (off until you name a repository) | After a LiteLLM summary, the transcript, team words and recorded notes go to the LiteLLM server you connected. Only the notes you approve, with their quoted line, speaker and meeting title, go to your GitHub repository. |
| Asking Shlomi a typed question | When you ask, the question, your recent turns, today's date, your team's names and the data needed to answer go to the LiteLLM server you connected. That data can include tickets, pull requests, presence, meeting summaries, transcript lines and Knowledge notes. Recordings, keys, private 1:1 notes and 1:1 meetings are never sent. |
| Talking to Shlomi (hold the microphone button) | Transcribed on your computer with the meeting transcript's model, made for Hebrew with English terms. The sound is never saved, and the words only go into the box. |
| Listening (Knowledge page, off until you turn it on) | Heard on your computer, only while charging, unlocked and not idle, with a floating window open. No sound is kept. Only passages that name your team's words, projects, repos or tickets and give a decision or reason are kept, as text. Listening sends nothing; a kept note goes to your LiteLLM server only when a question you ask Shlomi needs it. |

To keep the text on your computer too, install [Ollama](https://ollama.com/download) and run `ollama pull gemma3:4b`. Its models then show up in the same list.

**Add to calendar** on a task, question or change adds an event to your Google Calendar, once. Its title and time go to Google only when you press Save, and no guests are invited. Connect your calendar under **Settings**.

The speech models are [parakeet-tdt-0.6b-hebrew](https://huggingface.co/dm15/parakeet-tdt-0.6b-hebrew) by dm15 (CC BY 4.0), converted to ONNX, for the fast transcript (download 0.65 GB), or [ivrit-ai Whisper large v3 turbo](https://huggingface.co/Ibrerhim/sherpa-ivrit-whisper) for the most accurate one, [zipformer2-66m-streaming-he](https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he) by ivrit.ai (CC BY 4.0) for the live words only, Silero VAD and 3D-Speaker CAM++, run by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx).

## Your data

- Everything is stored in `data/`, which git ignores. Set `MUSTER_DATA_DIR` to keep it elsewhere.
- The files hold your tokens, 1:1 notes, meeting recordings and transcripts, and people's sick days. They are **not encrypted**, but only your user account can read them.
- Troop has **no login**, so it only listens on your own computer. Don't put it on a network without adding authentication in front of it.

## How the numbers work

| Number | Meaning |
| --- | --- |
| Development time | From the first move into a development status until the pull request is ready for review, so draft time counts here. Without a linked pull request, until the first move into a review status |
| Review time | From the pull request opening (for a draft, from when it is first marked ready) until it merges. Without a linked pull request, Jira's review status is used |
| Ticket time | From the first move into a development status until done |
| Capacity | Work finished per available day (days from your estimate field, or ticket counts), times the days that person is in during the sprint. Drives the sprint health on Today |
| Trends | One reading a week, each covering the previous four weeks |

Durations are in working days. Weekends, team holidays and the person's own days off don't count.

These numbers describe how work flows, not how good someone is. They can't see harder tasks, mentoring or reviews done for others, so Troop shows how much data is behind them and has no overall score or ranking.

## Battery

Measured on 29 December in a Linux container, not on a laptop battery, so compare the rows rather than reading them as battery life. CPU is % of one core. On Linux, this measures CPU and context switches of the server, its worker and a headless Chrome tab in four cases:

    npm run build
    node scripts/measure-battery.mjs --audio speech.wav

Chrome comes from `CHROME` or the PATH. `--seconds` sets the length of each case (60), and `--data` keeps a data folder with downloaded models. The transcribing case needs a file with real speech.

| Case | Server | Worker | Tab |
| --- | --- | --- | --- |
| Idle (server, no tab) | 0.0 %, 0.1 switches/s | 0.0 %, 0.0 switches/s | no tab |
| Tab open, untouched for 1 minute | 0.0 %, 0.0 switches/s | 0.0 %, 0.0 switches/s | 0.4 %, 12 switches/s |
| Recording | 1.0 %, 16 switches/s | 15.3 %, 554 switches/s | 9.5 %, 1087 switches/s |
| Transcribing | 5.3 %, 220 switches/s | 242.9 %, 727 switches/s | 9.2 %, 1156 switches/s |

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
| `src/lib` | Metrics, sprint health, trends and storage |
| `src/lib/sync` | Jira and GitHub clients |
| `tests` | Unit tests |
