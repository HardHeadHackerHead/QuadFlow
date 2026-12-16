---
name: snitch-verify-fixes
description: Re-check the open QuadFlow issues labelled snitch against the current code; move the ones that are fixed to QA with the evidence, leave a note on the rest.
allowed-tools: Bash, Read, Glob, Grep
user-invocable: true
argument-hint: [issue ref or path]
---

# Verify Snitch Fixes

Check whether the findings filed from Snitch reports (QuadFlow issues labelled `snitch`) are
fixed in the code as it is now. This skill is part of QuadFlow's Snitch plugin; the Snitch skills
themselves are by Snitch (https://snitchplugin.com).

Only check the issues: do not re-run an audit, do not look for new findings, and do not change
any code.

## Process

1. **List the open issues labelled `snitch`** (or only the one given as an argument, or those
   whose location is under the path given: `$ARGUMENTS`):

   ```bash
   quadflow issues list --label snitch --json
   ```

   Skip issues in `qa` unless the argument names them: they are already waiting for review.
   If there are none, say so and stop.

2. **Read each issue** (`quadflow issues get <ref> --json`): the location(s) `path:line`, the
   evidence, the suggested fix and the acceptance criteria.

3. **Look at the code now.** Open every location (the line may have moved: search the file for
   the quoted evidence or the function it names). Decide:
   - **fixed** — the problem the evidence shows is gone, and the fix does not just move it
     elsewhere (search for the same pattern nearby and in the obvious sibling files);
   - **not fixed** — the evidence is still there;
   - **unclear** — the code changed too much to tell, or the fix needs a runtime check you cannot
     do (a header set by the host, a cloud setting, …).

   Base every decision on what you read in the code. When in doubt, it is not fixed.

4. **Record the result on each issue:**

   - fixed: add a comment with the evidence, tick the criteria it meets and move it to QA for a
     person to confirm (agents move finished work to `qa`; a person closes it):

     ```bash
     quadflow issues comment <ref> --body "Snitch verify: fixed. <file:line> now <what the code does>; <the check you made>."
     quadflow issues criterion <ref> <criterionId> --checked true
     quadflow issues status <ref> qa
     ```

     Close it (`quadflow issues close <ref>`) instead only when the user asked you to close fixed
     issues.
   - not fixed or unclear: leave the status as it is and add a short comment saying what you
     found (`Snitch verify: not fixed - <file:line> still <evidence>` or
     `Snitch verify: unclear - <why>`).

5. **Report the summary**: how many issues were checked, which moved to QA (with refs), which
   are still open and why, and which were unclear.
