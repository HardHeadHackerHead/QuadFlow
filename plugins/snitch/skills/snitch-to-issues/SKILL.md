---
name: snitch-to-issues
description: Turn the findings in the Snitch reports of this project into QuadFlow issues - one issue per finding not already tracked, labelled snitch.
allowed-tools: Bash, Read, Glob, Grep
user-invocable: true
argument-hint: [report file]
---

# Snitch Findings to Issues

Read the reports Snitch wrote in this project and file each finding that is not tracked yet as a
QuadFlow issue. This skill is part of QuadFlow's Snitch plugin; the Snitch skills themselves are by
Snitch (https://snitchplugin.com).

## Process

1. **Find the reports** (or use the one given as an argument: `$ARGUMENTS`):
   - in the project root: `SECURITY_AUDIT_REPORT.md`, `UX_REVIEW.md`, `SEO_AUDIT_REPORT*.md`,
     other `*_REPORT.md` files Snitch wrote;
   - under `snitchfindings/` (one folder per target): every `*.md` report.

   If there is none, say so and stop: suggest running an audit first (`/snitch-security`,
   `/snitch-ux`, `/snitch-ada`, …).

2. **Read each report and list its findings.** For every finding take:
   - a short title (what is wrong, not the category name),
   - the location as `path:line` (all of them if there are several),
   - the severity the report gives,
   - the evidence (the quoted code or the observation, briefly),
   - the suggested fix,
   - the report file it came from.

   Skip findings the report marks as fixed, false positives, accepted or out of scope, and
   anything matched by `.snitch-ignore`. Do not invent findings the report does not contain.

3. **Skip findings that already have an issue.** Look before creating anything:

   ```bash
   quadflow issues list --label snitch --include-done --json
   quadflow issues list --search "<file name or key words>" --include-done --json
   ```

   A finding is tracked when an issue (open or done) names the same location and the same
   problem. When unsure, treat it as tracked and mention it in the summary.

4. **File each remaining finding**, mapping the severity to a priority (critical → `critical`,
   high → `high`, medium → `medium`, low/info → `low`):

   ```bash
   quadflow issues create "<title>" \
     --priority high \
     --labels snitch,security \
     --body "**Location:** src/api/login.ts:42

   **Severity:** High (from SECURITY_AUDIT_REPORT.md)

   **Evidence:**
   <quoted code or observation>

   **Suggested fix:**
   <the report's fix>" \
     --criterion "<testable condition that shows it is fixed>" \
     --json
   ```

   Add a second label for the kind of audit (`security`, `ux`, `accessibility`, `seo`, …). One
   issue per finding; group several locations of the same finding in one issue.

5. **Report the summary**: how many findings each report had, how many issues were created (with
   their refs), and which were skipped because they were already tracked or excluded.

Do not change any code while doing this: this skill only files issues.
