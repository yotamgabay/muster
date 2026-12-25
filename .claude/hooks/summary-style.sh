#!/bin/sh
# Runs on every prompt. Its output reaches Claude as a reminder of how the owner likes to be updated.
# Background events get a one-line reply, so the owner has only one summary to read: the answer to their own message.
if grep -qE 'SYSTEM NOTIFICATION - NOT USER INPUT|<task-notification>'; then
  cat <<'QUIET'
This is a background event and the owner did not write. Do not send a summary. Carry on with the work and end with one short line.
Say more only if something broke, or if the owner must act now. Keep news about features for the next time they write.
QUIET
  exit 0
fi
cat <<'STYLE'
How the owner wants to be answered. They read only this message, so it must stand alone:
- Answer their question first, in one or two sentences.
- 🆕 New features, only if any arrived since they last wrote: one line each, at most 12 words, saying what they can do now and where. No costs, tests or process.
- ⚠️ only for a failure or risk they do not know about yet. 👉 only for something they must do, with the link. Leave out empty groups.
- Never repeat what an earlier message already said, except an open 👉.
- Under 80 words in total. Plain words, no file names or internals.
STYLE
