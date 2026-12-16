# Snitch: Audits

[Snitch](https://snitchplugin.com) skills that audit the code in this project and prove each
finding with file and line evidence. They are by Snitch (MIT with Commons Clause), downloaded
from its GitHub repository; they are not part of QuadFlow.

- `/snitch-router` — not sure which skill fits? Ask it (it only runs when you type it).
- `/snitch-security` — security (OWASP/CWE, secrets, auth, injection; SARIF export).
- `/snitch-ux`, `/snitch-ada`, `/snitch-marketing` — UX and copy, accessibility (WCAG 2.2 AA)
  and i18n, SEO and AI-search visibility.
- `/snitch-adsready`, `/snitch-storeready`, `/snitch-voice`, `/snitch-devready` — paid-ads
  tracking, app-store submission, voice-agent call paths, AI-ready repo setup.

Conventions when running them:

- Reports land in the project: `SECURITY_AUDIT_REPORT.md` (and `.sarif`), `UX_REVIEW.md`,
  `SEO_AUDIT_REPORT.md`, and `snitchfindings/<target>/…`. Suggest adding `snitchfindings/` to
  `.gitignore` instead of committing reports unasked.
- Respect `.snitch-ignore`, `.snitch/memory.md` and `snitch-*.config.md` when present.
- Report before fixing: write the report and summarise it; change code only when the user asks.
- With the Issues module on: `/snitch-to-issues` files the findings as issues labelled `snitch`,
  `/snitch-verify-fixes` re-checks those issues against the code (both are QuadFlow's, not Snitch's).
