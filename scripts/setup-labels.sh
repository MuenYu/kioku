#!/usr/bin/env sh
# Creates or updates the issue labels. Usage: scripts/setup-labels.sh [owner/repo]
set -eu
repo="${1:-}"
args=""
[ -n "$repo" ] && args="--repo $repo"

label() { gh label create "$1" --color "$2" --description "$3" --force $args; }

label idea          "c5def5" "Product opinion or draft. Never implemented by agents"
label needs-design  "fbca04" "Direction agreed; details need design discussion"
label agent-ready   "0e8a16" "Acceptance criteria clear; an agent may implement"
label in-progress   "1d76db" "An agent is working on it"
label needs-review  "d93f0b" "Draft PR up; waiting for human review"
label bug           "b60205" "Something behaves wrongly"
label upstream      "5319e7" "Blocked on or caused by NSH or another dependency"
