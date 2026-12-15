#!/usr/bin/env bash
# Move an issue on the "Song Showdowns" project board.
# Usage: scripts/board.sh <issue-number> "Todo|In Progress|In Review|Done"
set -euo pipefail
ISSUE="$1"; STATUS="$2"
OWNER=Hyaxon; REPO=song-showdowns; PROJECT=5
PROJECT_ID=$(gh project view "$PROJECT" --owner "$OWNER" --format json -q .id)
FIELD=$(gh project field-list "$PROJECT" --owner "$OWNER" --format json -q '.fields[] | select(.name=="Status")')
FIELD_ID=$(jq -r .id <<<"$FIELD")
OPTION_ID=$(jq -r --arg s "$STATUS" '.options[] | select(.name==$s) | .id' <<<"$FIELD")
[ -n "$OPTION_ID" ] || { echo "Unknown status: $STATUS" >&2; exit 1; }
ITEM_ID=$(gh project item-list "$PROJECT" --owner "$OWNER" --limit 500 --format json \
  -q ".items[] | select(.content.number==$ISSUE and .content.repository==\"$OWNER/$REPO\") | .id")
[ -n "$ITEM_ID" ] || ITEM_ID=$(gh project item-add "$PROJECT" --owner "$OWNER" --url "https://github.com/$OWNER/$REPO/issues/$ISSUE" --format json -q .id)
gh project item-edit --id "$ITEM_ID" --project-id "$PROJECT_ID" --field-id "$FIELD_ID" --single-select-option-id "$OPTION_ID" >/dev/null
echo "#$ISSUE → $STATUS"
