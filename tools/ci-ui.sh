#!/usr/bin/env bash
# What GitHub's test runs (ci.yml: the server and the apps; ui.yml: the
# website) said about a branch, from the public API. They run on every push to
# master, rel-* and ui-* branches; push any other branch under a ui-* name:
#
#   git push origin HEAD:ui-<your-branch>
#   tools/ci-ui.sh ui-<your-branch>                  # the latest runs
#   tools/ci-ui.sh ui-<your-branch> --sha <commit>   # those of that commit
#   tools/ci-ui.sh ui-<your-branch> --wait           # wait for the end
#
# Exit: 0 green, 1 red, 3 still running (without --wait), 2 no answer.
exec node "$(dirname "$0")/ci/ci-ui.js" "$@"
