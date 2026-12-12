# Sprints

## Sprint 0 · Synthetic demonstration
Acceptance requires desktop and mobile browser evidence, missing-field behavior, a matching receipt, an unverified receipt case and an exportable evidence report. Docker Compose and GitHub Actions carry the repeatable runner.
The initial GitHub Actions browser run passed all three cases and uploaded the synthetic evidence.

## Sprint 1 · Agency pilot
Acceptance requires a signed-off scope, a named confirmation contact and an agency-reviewed evidence report with a retest record when applicable.

Use the [pilot run sheet](PILOT.md) to capture scope, the five-submission allowance, destination evidence, and the outcome of one retest.

## Sprint 2 · White-label delivery

Acceptance: one profile supplies the app and evidence reports, with an alternative profile exercised in CI. The shared profile includes optional embedded PNG logo, favicon and support email. Owner setup and sign-in persist in SQLite. Owners can edit and export persisted branding from the authenticated GUI. Direct PNG upload is available in the editor. On-demand report generation remains next.
