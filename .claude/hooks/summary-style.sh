#!/bin/sh
# Runs on every prompt. Its output reaches Claude as a reminder of how the owner likes to be updated.
cat <<'STYLE'
Summary style the owner asked for. It applies to the final message of each turn:
- Very short and easy to scan: aim for under 120 words, one line per point.
- Start with one sentence that says where things stand.
- Then only the groups that apply, each with its icon: ✅ Done, 🔧 In progress, ⚠️ Problem or untested, 👉 Needs you.
- Put anything needed from the owner last, with the exact link or command.
- Plain words. No file names, internals or process unless asked. Never drop a failure or a risk to save space.
STYLE
