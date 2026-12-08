# Changelog

## v0.2.1 · 2026-12-08

- Recognize common phone formats, plain-text email, and indications of protected email in the page HTML.
- Report an unverified contact route without suggesting that existing contact information be added or moved.
- Remove the automated backup-email suggestion and add regression tests for missed contact details.

## v0.2.0 · 2026-12-08

First versioned snapshot of the hosted Website Checkup.

- Added an owner-private, browser-based edition alongside the original Mac tool.
- Added a prioritized recommendation and a plain-language reason based on the contact path and sampled link results.
- Split confirmed broken links from blocked or inconclusive checks. Added handling for working same-page contact links.
- Made a backup email an optional improvement for form-only sites, not a priority fix or part of the copied HubSpot note.
- Added tests for sign-in and rate limiting, link handling, recommendation priority, and the optional-advice rule.

Earlier development is recorded in Git history. The [VERSION](VERSION) file records the current hosted version.
