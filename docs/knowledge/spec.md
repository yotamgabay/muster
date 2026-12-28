# Spec: passive listening and a Knowledge tab

Status: spec only, no code. The next job builds a first version from this file.

Not legal advice. Products and law are from the author's knowledge, not checked online. Numbers are estimates.

## 1. Idea and direction

- While the laptop is plugged in, Troop listens in the background, and the listening is visible.
- It keeps only knowledge worth keeping: the team's systems, decisions and why they were made.
- Results land in a **Knowledge** tab, apart from Meetings.
- Direction: Troop moves from team management toward knowledge.
- Everything stays on the lead's own computer.

## 2. Existing products

| Product | How it captures | What it keeps | Lesson |
|---|---|---|---|
| Limitless pendant | Wearable, records all day, cloud | Transcripts; had a consent mode for new speakers. Bought by Meta late 2025; pendant sales stopped | Consent for others matters from day one |
| Rewind | Local screen and audio memory | Searchable history of everything | Wound down with its business model; "keep everything" is hard to sell |
| Bee | Always-listening wearable | Summaries and facts. Bought by Amazon 2025 | Useful summaries beat raw archives |
| Omi | Open-source wearable | Continuous transcription | Open source alone does not keep sound local |
| Granola | User starts it for each meeting | Notes; keeps no audio | Keeping no audio builds trust |
| Otter | Bot joins the call | Transcripts. Sued in the US in 2025 over consent | A visible bot is not enough; the other side must agree |
| Plaud | Press to record | Recordings and transcripts | Explicit start is the least surprising |
| Microsoft Recall | Screen snapshots, not sound | Searchable screen history | Backlash led to opt-in and on-device storage |
| Pixel Now Playing | On-device cascade | Only the result (song name) | Cheap first steps and keeping only the result work |

None of these does all of the following: civilian use, local processing, Hebrew, and keeping only work knowledge.

## 3. Personas

These people are invented. They are not interviews. Each uses they/them.

**Team leads (from `.factory/people-before.md`)**

- **Priya Raman**, development team lead (eight people, two-week sprints). Wants flow and fewer waiting pull requests. Refuses anything that ranks their people or needs setup. Spec: suggestions only, no scores; setup is one 30-second recording and one confirmation.
- **Tomas Okafor**, DevOps team lead (six people, platform work). Wants to know which planned ticket is blocked and why. Refuses anything heavy on a 16 GB laptop. Spec: light cascade, stops when a meeting or Ask Shlomi runs.
- **Anika Lindqvist**, head of the technology division (four leads). Wants one answer about dependencies and "done". Refuses numbers that repeat the screen. Spec: Knowledge shows topics and decisions, not counts.

**New personas**

- **Noam Ben-David**, a developer at the next desk. Not asked, wary of being recorded. Wants to know whether their voice is captured. Refuses anything that records others. Spec: the lead's voice must match before any words are made; no audio is kept; no speaker names are stored.
- **Sasha Levi**, the company's security and privacy officer. Wants a written basis, data minimisation and a clear stop. Refuses any cloud transfer of sound or text. Spec: local only, nothing sent to LiteLLM, Jira or GitHub, written approval required (section 9).

## 4. Detecting relevance

The cascade runs in order. Each step runs only if the step before passed.

1. **Loudness**: is there sound above the floor?
2. **Silero voice detection**: is there a human voice?
3. **The lead's own voice**: a CAM++ voice print that the lead records once, about 30 seconds. Is the lead speaking in this stretch?
   - Stretch: a run of voiced segments from step 2 with gaps under 2 seconds, cut into pieces of at most 60 seconds (the sound memory limit).
   - Enough: at least 15 seconds of the lead's speech in the stretch, and a likeness of at least 0.7 to the lead's print.
   - Only the lead's segments become words. Other people's segments in the stretch are dropped unheard.
   - These figures are starting values to measure, not results.
4. **Live words**: Hebrew words from the zipformer model already used for live words.
5. **Plain matching**: team words, Jira ticket keys, project names, repository names, and phrases for decisions and reasons, in Hebrew and English. Examples: "we decided", "the reason is", "החלטנו", "בגלל ש".

Rule: relevant = a system term AND a decision or explanation phrase within 60 seconds.

- No language model and no new dependency in v1. A local Ollama check is a later option.
- Weak point: the light model is poor at English terms inside Hebrew, so v1 will miss things. Measure on the lead's own speech before trusting it.
- Never load the large transcript models for listening.

## 5. Power and memory

| Item | Estimate | How to measure |
|---|---|---|
| Downloads already used for live words | About 102 MB (words 72, voice detection 2, voice prints 28) | File sizes on disk |
| Memory budget | At most 400 MB | Task manager, peak resident size while listening |
| Processor | On average under 5% | Task manager, averaged over a one-hour listen |
| Extra power | 1-3 W while people talk; near zero in silence | Battery report before and after, with the same load |

Rules:

- Runs only while charging. Browser check: `navigator.getBattery().charging`.
- "Battery saver" cannot be read from a browser, so "plugged in" is the only rule.
- No battery API means listening is unavailable.
- One worker process. It exits on pause, so memory returns.

## 6. Kept and thrown away

| Data | Rule |
|---|---|
| Sound | At most 60 seconds in memory. Never on disk |
| Lead's voice print | Stored on this computer at setup, its sound is not. Deleted in Settings, which turns listening off |
| Words from stretches without the lead's voice | Never made |
| Irrelevant words | Dropped at once, no log |
| Relevant stretch | A suggestion in memory only. Gone after 10 minutes or on restart |
| Kept note | Only when the lead clicks **Keep**: the words of the matched stretch as heard, cut to 500 characters, which the lead can edit before Keep; plus a topic (the matched term) and the date. Editable and deletable |

Never kept:

- No audio.
- No speaker names.
- No new voice prints of others.
- Stretches with health, salary, leave, performance or dismissal words (Hebrew and English) are dropped.
- Nothing goes to LiteLLM, Jira or GitHub.

## 7. Consent and law in Israel

**Wiretap Law 1979** (חוק האזנת סתר)

- A participant may record a conversation they are part of.
- Recording or listening to a conversation you are not part of, without a party's consent, is a crime (up to 5 years).

**Privacy Protection Law 1981, with Amendment 13** (in force August 2025)

- Requires purpose, notice and data security.
- Stronger enforcement.
- Biometric data, including voice prints, is especially sensitive.

**Workplace monitoring: the Isakov ruling** (National Labour Court, 2011)

- Needs a legitimate purpose, proportionality, openness and consent.

How the design answers, and what it cannot do:

- A voice match does not prove the lead is part of the talk. They may speak near others.
- The lead must pause when they are not part of the talk, and dismiss any suggestion from talk they were not in.
- The microphone still hears others briefly, to decide. This is the gap the spec cannot close.
- Ask company counsel before real use.

## 8. Controls

- Off by default.
- Turned on in Settings only after the lead records their voice and confirms: "My company allows this and my team knows".
- A top-bar **Listening** mark whenever the microphone is open.
- One click pauses and releases the microphone.
- Pause stays until the lead resumes, including after a reload.
- Stops on:
  - unplug;
  - a meeting recording;
  - Ask Shlomi talking;
  - sample data;
  - 30 minutes without the lead's voice (resume by click).
- Never starts when Troop is not open in the browser.

## 9. Company policy and trust

- Get written approval from security, legal and HR.
- Send a short team notice, two sentences in each language:
  - English: "While my laptop is charging, Troop may listen and keep only work knowledge, such as systems and decisions. Anyone can ask me to pause it, or to see and delete a note."
  - Hebrew: "כשהמחשב שלי בטעינה, Troop עשויה להקשיב ולשמור רק ידע עבודה, כמו מערכות והחלטות. כל אחד יכול לבקש ממני להשהות זאת, או לראות ולמחוק הערה."
- Never in one-to-ones or personal talk.
- No use for reviews of people.
- Pause before a call: Troop cannot detect one, and speakers let the other side be heard.

## 10. Knowledge page and first version

- A top-bar tab after Meetings.
- Layout: suggestions on top (Keep, Dismiss); then kept notes, newest first, grouped by topic; one search box; edit and delete.
- Almost no text. Direction: show, do not tell.
- Data: a `knowledge` table (id, day, topic, text) in the live data only. The table goes in `SCHEMA` in `src/lib/db.ts`; its queries go in a new `src/lib/knowledge/store.ts`. The v1 job adds that file to the SQL rule in AGENTS.md.
- Reuse:
  - `getUserMedia` as in `src/app/meetings/recorder.ts`;
  - `public/recorder-worklet.js`;
  - Reuse the models (`LIGHT`), the `OnlineRecognizer` settings in `hear()`, `speechStream()` and `printOf()` (not exported today). Do not reuse `captions()` or `hearVoices()`: they read a file. Send sound over stdin, as `--say` does (`src/lib/meetings/talk.ts`).
- Sound goes to 127.0.0.1 only and stays in memory.
- New worker files go into `release/pack.mjs`.
- The job that builds v1 updates the AGENTS.md and README privacy rows.

## 11. Acceptance criteria for v1

1. No sound, words or suggestion is written to disk before Keep.
2. No words are made without the lead's voice.
3. Off by default.
4. No listening when not charging, when paused, during a recording, or on sample data.
5. Pause releases the microphone.
6. A suggestion expires after 10 minutes.
7. Sensitive words drop the stretch.
8. The relevance rule of section 4 holds.
9. The Listening mark shows whenever the microphone is open.
10. Cannot be turned on without the voice recording and the confirmation.
11. Stops after 30 minutes without the lead's voice.

## 12. Edge cases

- No notes: show an icon and no explanation.
- Hundreds of notes: the list still scrolls and searches.
- Two tabs open: only one listens.
- Existing data without the `knowledge` table: created on first open.
- Phone: read only, no listening.
- Dark mode: uses theme tokens.
- Microphone unplugged: listening stops and the mark goes off.
- Long, noisy day: the memory and processor budgets still hold.
- Lead on a video call: Troop cannot detect it. The lead pauses first; the Listening mark stays visible.

## 13. Pages to cut or merge

| Page | Decision |
|---|---|
| Sprint | Already removed. Do not bring back |
| Presence | Move under Team, keeping its data (Today's "who is away" needs it) |
| Reviews | Move under Team, not delete (the owner asked for its figures on 26 Dec) |
| Standup | Stays under Today |
| Resulting tabs | Today, Meetings, Knowledge, Team |

v1 only adds Knowledge. The moves wait for the owner's yes.

## 14. Open questions for the owner

Each question has the default the spec takes.

- Move Presence and Reviews under Team? **Default: no, not yet.**
- Does the company allow it? **Default: off until confirmed.**
- Listen only per session instead of all day? **Default: all day while on, with the 30-minute stop.**
- May notes go to LiteLLM to be tidied? **Default: no.**
- Keep sound? **Default: never.**
- May teammates see notes? **Default: no, the lead only.**
- A "keep the last minute" button? **Default: not in v1.**
- Does listening need the desktop app with the browser closed? **Default: not in v1.**
