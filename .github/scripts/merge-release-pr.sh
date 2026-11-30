#!/usr/bin/env bash
# Merges the release-please PR after its merge onto BASE_SHA passed the test suite, then starts
# release-please again so that it tags the release and runs release.yml.
#
# The merge is made with GITHUB_TOKEN. A push made with GITHUB_TOKEN starts no workflow run, but a
# workflow_dispatch event does. So this script dispatches release-please.yml on main after the merge.
#
# The script merges only the exact code that was tested:
#   - main MUST still be BASE_SHA. When main moved, this run stops without a merge and warns. The
#     next push to main (or a dispatch of release-please.yml) tests the PR again on the new main.
#   - the PR head MUST still be HEAD_SHA. GitHub rejects the merge when the head changed (sha=).
#
# Environment:
#   GH_TOKEN   token with contents, pull-requests and actions write (required)
#   REPO       owner/name (required)
#   BASE_SHA   the main commit the tested merge was made on (required)
#   NUMBER     release PR number (required)
#   HEAD_SHA   release PR head that was tested (required)
#   DRY_RUN    when "true", print the merge and the dispatch, and do neither
# Exit status: 0 when merged and dispatched, or when main moved (nothing to do); 1 otherwise.
#
# When the PR is already merged (an earlier run merged it and its dispatch failed), the script only
# dispatches. A dispatched run with nothing to release changes nothing, so this is safe to repeat.
set -euo pipefail

: "${REPO:?REPO is required}" "${BASE_SHA:?BASE_SHA is required}"
: "${NUMBER:?NUMBER is required}" "${HEAD_SHA:?HEAD_SHA is required}"
DRY_RUN="${DRY_RUN:-false}"

dispatch() {
  if [[ "$DRY_RUN" == "true" ]]; then
    echo "DRY RUN: would dispatch release-please.yml on main."
    return
  fi
  gh workflow run release-please.yml --repo "$REPO" --ref main
  echo "Dispatched release-please.yml on main to tag the release."
}

pr="$(gh api "repos/$REPO/pulls/$NUMBER")"
state="$(jq -r .state <<<"$pr")"
merged="$(jq -r .merged <<<"$pr")"
head="$(jq -r .head.sha <<<"$pr")"
if [[ "$merged" == "true" && "$head" == "$HEAD_SHA" ]]; then
  echo "PR #$NUMBER (head $HEAD_SHA) is already merged; dispatching the release run again."
  dispatch
  exit 0
fi

main="$(gh api "repos/$REPO/commits/main" --jq .sha)"
if [[ "$main" != "$BASE_SHA" ]]; then
  echo "::warning::main is now $main, not the tested base $BASE_SHA. PR #$NUMBER is not merged by this run; the next push to main tests and merges it, or run: gh workflow run release-please.yml --ref main"
  exit 0
fi

if [[ "$state" != "open" ]]; then
  echo "::error::PR #$NUMBER is $state, not open."
  exit 1
fi
if [[ "$head" != "$HEAD_SHA" ]]; then
  echo "::error::PR #$NUMBER head is $head, not the tested head $HEAD_SHA."
  exit 1
fi

if [[ "$DRY_RUN" == "true" ]]; then
  echo "DRY RUN: would merge PR #$NUMBER (head $HEAD_SHA) onto $BASE_SHA by rebase."
else
  gh api --method PUT "repos/$REPO/pulls/$NUMBER/merge" -f merge_method=rebase -f sha="$HEAD_SHA" >/dev/null
  echo "Merged PR #$NUMBER (head $HEAD_SHA)."
fi
dispatch
