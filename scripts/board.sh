#!/usr/bin/env bash
# Move an issue on the "Song Showdowns" project board (2-3 cheap GraphQL calls).
# Usage: scripts/board.sh <issue-number> "Todo|In Progress|In Review|Done"
set -euo pipefail
ISSUE="$1"; STATUS="$2"
OWNER=Hyaxon; REPO=song-showdowns
PROJECT_ID=PVT_kwHOBn3dac4Bv5Uu
FIELD_ID=PVTSSF_lAHOBn3dac4Bv5Uuzht3w-g
case "$STATUS" in
  "Todo") OPTION_ID=86979a40 ;;
  "In Progress") OPTION_ID=a34863f1 ;;
  "In Review") OPTION_ID=7c57dcd8 ;;
  "Done") OPTION_ID=9e0fb1f3 ;;
  *) echo "Unknown status: $STATUS" >&2; exit 1 ;;
esac
LOOKUP=$(gh api graphql -f owner="$OWNER" -f repo="$REPO" -F n="$ISSUE" -f query='
  query($owner:String!,$repo:String!,$n:Int!){repository(owner:$owner,name:$repo){issue(number:$n){
    id projectItems(first:10){nodes{id project{id}}}}}}')
ITEM_ID=$(jq -r --arg p "$PROJECT_ID" '.data.repository.issue.projectItems.nodes[] | select(.project.id==$p) | .id' <<<"$LOOKUP")
if [ -z "$ITEM_ID" ]; then
  ISSUE_NODE=$(jq -r .data.repository.issue.id <<<"$LOOKUP")
  ITEM_ID=$(gh api graphql -f p="$PROJECT_ID" -f c="$ISSUE_NODE" -f query='
    mutation($p:ID!,$c:ID!){addProjectV2ItemById(input:{projectId:$p,contentId:$c}){item{id}}}' \
    -q .data.addProjectV2ItemById.item.id)
fi
gh api graphql -f p="$PROJECT_ID" -f i="$ITEM_ID" -f f="$FIELD_ID" -f o="$OPTION_ID" -f query='
  mutation($p:ID!,$i:ID!,$f:ID!,$o:String!){updateProjectV2ItemFieldValue(input:{
    projectId:$p,itemId:$i,fieldId:$f,value:{singleSelectOptionId:$o}}){projectV2Item{id}}}' >/dev/null
echo "#$ISSUE → $STATUS"
