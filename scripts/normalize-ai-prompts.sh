#!/usr/bin/env bash
# Rewrites AI_PROMPTS.txt so every prompt is its own entry in the format at the top of the file:
#
#   ================================================
#   Date: ...
#   Student: ...
#   Tool: ...
#   Related Requirement: ...
#
#   Prompt: ...
#
#   How the output was used: ...
#
# Usage:  scripts/normalize-ai-prompts.sh [--check] [file]
#   (no flag)  rewrite the file in place (git has the old version)
#   --check    change nothing; exit 1 if the file is not normalized (for CI or a pre-commit hook)
#
# What it fixes, and nothing else (no wording is changed):
#   - a separator above every Date line, and none anywhere else;
#   - a second prompt inside one entry (no new Date line, it starts at Student:, Tool:,
#     Related Requirement: or Prompt:, or at a "Follow-up prompt ...:" line) becomes its own entry
#     that repeats the date, student and tool above it;
#   - missing Student / Tool / Related Requirement / Prompt / How lines become "Not recorded";
#   - one blank line between the header lines, Prompt and How; trailing spaces removed;
#   - the file's own line endings (LF or CRLF) are kept.
# Changes that need a human look are listed on stderr.

set -euo pipefail

check=false
file=""
for arg in "$@"; do
  case "$arg" in
    --check) check=true ;;
    -h|--help) sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) file="$arg" ;;
  esac
done
file="${file:-$(cd "$(dirname "$0")/.." && pwd)/AI_PROMPTS.txt}"
[ -f "$file" ] || { echo "not found: $file" >&2; exit 2; }

crlf=false
if [ "$(tr -cd '\r' < "$file" | wc -c)" -gt 0 ]; then crlf=true; fi

work="$(mktemp)"
trap 'rm -f "$work"' EXIT

# Parse into entries and print them in the standard layout (the format block at the top is kept).
tr -d '\r' < "$file" | sed 's/[ \t]*$//' | awk '
function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
function note(msg, at) { printf "  line %d: %s\n", at ? at : NR, msg > "/dev/stderr" }

# Prints the entry being built, then clears it.
function flush() {
  if (!open) return
  if (count > 0) { print SEP }   # the format block already ends with the separator above the first entry
  count++
  print "Date: " (date == "" ? "Not recorded" : date)
  print "Student: " (student == "" ? "Not recorded" : student)
  print "Tool: " (tool == "" ? "Not recorded" : tool)
  print "Related Requirement: " (req == "" ? "Not recorded" : req)
  print ""
  print "Prompt: " (prompt == "" ? "Not recorded" : prompt)
  print ""
  print "How the output was used: " (how == "" ? "Not recorded" : how)
  if (student == "") note("entry of " date " has no Student line: wrote \"Not recorded\"", startline)
  if (tool == "") note("entry of " date " has no Tool line: wrote \"Not recorded\"", startline)
  if (req == "") note("entry of " date " has no Related Requirement line: wrote \"Not recorded\"", startline)
  if (prompt == "") note("entry of " date " has no Prompt: wrote \"Not recorded\"", startline)
  if (how == "") note("entry of " date " has no How the output was used: wrote \"Not recorded\"", startline)
  open = 0
}

# Starts a new entry. inherit=1 copies the date, student, tool and requirement of the last one,
# for a second prompt that has no header of its own.
function begin(inherit,   keep) {
  if (open) { pd = date; ps = student; pt = tool; pr = req; flush() }
  if (inherit) { date = pd; student = ps; tool = pt; req = pr } else { date = ""; student = ""; tool = ""; req = "" }
  prompt = ""; how = ""; field = ""; open = 1; hasprompt = 0; hashow = 0; startline = NR
}

BEGIN { SEP = "================================================"; seps = 0; open = 0; count = 0; field = "" }

# The format block at the top is kept exactly as written: it ends with the second separator.
!template_done {
  print
  if ($0 ~ /^=+$/) { seps++; if (seps == 2) { template_done = 1 } }
  next
}

/^=+$/ { blanks = 0; next }                      # separators are regenerated

/^$/ { blanks++; next }                          # blank lines are layout, unless text continues below

{
  line = $0
  if (line ~ /^Follow-up prompt[^:]*:/) {        # a follow-up with no "Prompt:" label
    note("\"" substr(line, 1, 40) "...\" had no Prompt: label: made it a separate entry")
    line = "Prompt: " line
  }
  if (match(line, /^(Date|Student|Tool|Related Requirement|Prompt|How the output was used):/)) {
    name = substr(line, 1, RLENGTH - 1)
    value = trim(substr(line, RLENGTH + 1))
    blanks = 0
    if (name == "Date") {
      begin(0); date = value
    } else {
      # A header or Prompt line after the How of an entry starts a second prompt in the same block.
      if (!open) begin(0)
      else if (hashow) { note("second prompt in the entry of " date ": made it its own entry"); begin(1) }
      else if (name == "Prompt" && hasprompt) { begin(1) }
      if (name == "Student") student = value
      else if (name == "Tool") tool = value
      else if (name == "Related Requirement") req = value
      else if (name == "Prompt") { prompt = value; hasprompt = 1 }
      else { how = value; hashow = 1 }
    }
    field = name
    next
  }
  # Anything else continues the field above it (bullet lists, extra paragraphs).
  if (open && (field == "Prompt" || field == "How the output was used")) {
    pad = ""; for (i = 0; i < blanks; i++) pad = pad "\n"
    if (field == "Prompt") prompt = prompt pad "\n" line; else how = how pad "\n" line
    blanks = 0
  } else if (open) {
    note("text outside any field was attached to the previous field: " substr(line, 1, 50))
  }
}

END {
  if (open) { pd = date; ps = student; pt = tool; pr = req; flush() }
  print "entries: " count > "/dev/stderr"
}
' > "$work" 2> "$work.report" || { cat "$work.report" >&2; rm -f "$work.report"; exit 1; }
sed -i 's/^entries: /  entries written: /' "$work.report"

if $crlf; then sed -i 's/$/\r/' "$work"; fi

if cmp -s "$work" "$file"; then
  echo "AI_PROMPTS.txt is already normalized."
  rm -f "$work.report"
  exit 0
fi

if $check; then
  echo "AI_PROMPTS.txt is not normalized. Run scripts/normalize-ai-prompts.sh" >&2
  rm -f "$work.report"
  exit 1
fi

cp "$work" "$file"
echo "Normalized $file"
cat "$work.report" >&2
rm -f "$work.report"
