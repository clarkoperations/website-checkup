# Changelog

## v0.4.22 · 2026-12-11

- Page Scan reports contact evidence found before the existing 750,000-byte HTML limit instead of discarding it. Partial scans explicitly withhold full-page verdicts and missing-content findings.
- Distinguish non-HTML responses from oversized pages. Quick Link Check, Full Audit, daily checks, size limits, and the number of requests are unchanged.

## v0.4.21 · 2026-12-11

- Fix a Page Scan false negative where an element ID handler could replace the callback that ends hidden markup. Normal links and contact text after theme scripts and styles are now detected again.
- Reproduce the failure against The Burg Coffee & Kitchen and cover overlapping and nested HTML handlers in tests. Hidden and template links still do not count as usable routes. No additional requests or checks.

## v0.4.20 · 2026-12-11

- Full Audit lists the sampled pages and link labels pointing to an address that returned 404 or 410, including ordinary links as well as contact and booking links.
- Distinguish missing URLs listed in the sitemap from those found in page markup. Use the existing crawl sample, without additional requests or daily checks.

## v0.4.19 · 2026-12-11

- Full Audit shows a contact-options summary in the report and copied note. It distinguishes inquiry forms, clickable phone and email links, contact details in text, and forms or embeds of unclear purpose.
- Count distinct final pages after redirects and don't include phone numbers or email addresses in the summary. No calls, emails, form submissions, extra requests, or daily checks.

## v0.4.18 · 2026-12-11

- Full Audit surfaces phone and email links with missing destinations as review findings rather than only in the per-page detail. Missing destinations are more urgent when the same page contains no alternate form or dialable link.
- Group identical missing or mismatched contact-link findings across sampled pages. No calls, emails, or extra requests or daily checks.

## v0.4.17 · 2026-12-11

- Full Audit reports when the 10-URL sampling limit is reached and how many discovered URLs were left out. When redirects end at the same page, distinguish readable responses from distinct pages.
- Keep coverage and sitemap discovery in the copied note as well as the report. Page Scan no longer suggests it found links when it found none eligible. No request or allowance changes.

## v0.4.16 · 2026-12-11

- Full Audit flags sampled contact or booking links that land back on the homepage even though the final page returns successfully. Review the link and its destination rather than calling it broken.
- If a homepage inquiry form was detected, note that the redirect may be intentional and do not make it the top recommendation. No extra requests or daily checks.

## v0.4.15 · 2026-12-11

- Full Audit shows the actual repeated title and affected sampled pages, and suggests a review rather than claiming a search problem.
- Skip pages that request no indexing, alternate canonical URLs, repeated final destinations, and URL variants. Compare the collected title rather than the shortened display version. No additional requests or daily checks.

## v0.4.14 · 2026-12-11

- Page Scan and Full Audit flag plain-text email or phone fields in detected inquiry forms when the HTML provides no mobile keyboard hint. Reports recommend checking on a phone, not changing validation.
- Ignore unrelated forms and fields with explicit keyboard hints, correct field types, custom controls, or hidden or disabled markup. No forms are submitted, and no extra requests or daily checks are used.

## v0.4.13 · 2026-12-11

- Full Audit shows one evidence-backed starting point, with the affected URL or an example from a grouped finding. Distinguish actions backed by observed evidence from checks to verify first.
- Include the starting point in the copied note and PDF. Do not invent a repair for a clean sample.
- No additional requests or check allowance changes.

## v0.4.12 · 2026-12-11

- Compare simple email addresses and phone numbers in link text with their clicked destinations. Flag differences for review across Page Scan, Quick Link Check, and Full Audit without exposing the values in the report.
- Equivalent phone formatting, ambiguous recipients and numbering formats, and links hidden in the source do not trigger this comparison.
- No calls, emails, network requests, or daily checks are added.

## v0.4.11 · 2026-12-11

- Exclude contact text and clickable links in templates, fallback markup, and explicitly hidden HTML from ordinary contact evidence. Page Scan reports hidden contact links separately because a menu or script may reveal them.
- Quick Link Check and Full Audit skip links marked inactive in the source when discovering pages. They do not change site settings or submit forms.
- No extra network requests or allowance changes.

## v0.4.10 · 2026-12-11

- When a response explicitly identifies a browser challenge, stop instead of analyzing it as the target page, even for HTTP 200. Do not follow or retry the challenge.
- Distinguish challenged URLs from confirmed missing pages and other unverified results. Full Audit coverage shows readable HTML and incomplete results separately.
- No change to request limits or check allowance.

## v0.4.9 · 2026-12-11

- Page Scan identifies supported embedded maps, video players, forms, and scheduling widgets in the checked HTML, including common deferred embeds.
- Flag recognized frames without a title or ARIA labeling attribute for review. Do not treat an embed as a verified contact route, a working player, or a submitted form.
- No embedded URLs are requested or included in the report, and no additional live checks are used.

## v0.4.8 · 2026-12-11

- Page Scan flags image-only links and buttons when checked markup offers no discernible name. Decorative standalone images and controls with an apparent label are not flagged by this check.
- Include counts and example same-site paths (without query strings) in the report. This is a prompt to verify the rendered control, not a screen-reader or conformance test.
- No extra requests or daily allowance use.

## v0.4.7 · 2026-12-11

- Prioritize contact and booking links whose sampled destination returned HTTP 404 or 410. Show the link wording and source pages in the report and exports.
- Upgrade the existing missing-page finding instead of duplicating it. A blocked or unsampled destination remains unverified.
- No additional requests, changes to check limits, or new manual mode.

## v0.4.6 · 2026-12-11

- Cross-check each page’s declared canonical URL against responses the same Full Audit already collected. Flag sampled targets that return HTTP 404/410 or explicitly ask not to be indexed.
- Resolve relative canonical URLs against the HTML base and deduplicate identical declarations. Never fetch a destination just because it appears in the canonical tag.
- Unsampled and blocked targets get no verdict. No change to the crawl or check allowance.

## v0.4.5 · 2026-12-11

- Group identical Full Audit HTML findings before choosing the top three priorities, and list the sampled pages under each finding.
- Keep different evidence and per-URL response problems separate. Grouped evidence carries through to report exports and the copied summary.
- No additional network requests or usage changes. Page Scan and Quick Link Check are unchanged.

## v0.4.4 · 2026-12-11

- Flag explicit mobile zoom restrictions in the viewport tag in Page Scan and sampled Full Audit pages.
- Include the exact detected setting and explain that browsers may override it. This is a source check, not a rendered accessibility result.
- No new requests, APIs, or daily checks are used.

## v0.4.3 · 2026-12-11

- Distinguish phone and email links with plausible destinations from empty links and unfamiliar formats.
- Flag empty links as browser follow-up, not confirmed broken links. Keep existing form or other contact evidence in view.
- No calls, emails, or additional live requests are made.

## v0.4.2 · 2026-12-11

- Lead Page Scan and its exports with one evidence-backed next step. Separate observations from browser follow-up and state when no priority issue was found.
- No new live requests or daily allowance use. Quick Link Check and Full Audit retain their existing flows.

## v0.4.1 · 2026-12-11

- Report business phone and email found in structured data separately from on-page customer contact routes.
- Ignore personal author records and invalid values; never follow remote metadata references. No extra requests or daily allowance use.

## v0.4.0 · 2026-12-11

- Replace standalone Browser review with one optional observation in the report, copied and exported separately from scan evidence.
- Page Scan distinguishes matching same-page contact targets from links with no target in the checked HTML. Script-dependent links remain a browser follow-up, not confirmed broken links.
- No additional requests or daily allowance use for the new check.

## v0.3.9 · 2026-12-11

- Add a standalone Browser review mode with no automated requests or checks used.
- Record phone layout, menu, contact, form-label, and keyboard observations without submitting any forms.
- Include separately labeled reviewer observations in the copyable HubSpot note and PDF, alongside any scan findings. Unchecked items are omitted.

## v0.3.8 · 2026-12-11

- Add social preview tags and image-sizing evidence to Page Scan without loading extra pages or assets.
- Distinguish inquiry form markup from login, signup, upload, and unverified embeds. No submissions are tested.
- Keep the same single-page fetch and daily audit allowance exemption.

## v0.3.7 · 2026-12-08

- Open PageSpeed Insights in the current tab to avoid mobile browser popup restrictions.
- Add a copyable PageSpeed link with manual selection when clipboard access is unavailable.

## v0.3.6 · 2026-12-08

- Expand the one-page scan with grouped contact evidence, address and opening-hours signals, form-label checks, and concrete examples of vague controls or generic headings.
- Separate verified priorities from things that need a browser review, and avoid suggesting a contact fix when the markup already shows a way to get in touch.
- Keep the single-page fetch and daily allowance exemption. Carry the new evidence into the report and copyable note.

## v0.3.5 · 2026-12-08

- Open an in-app export preview instead of relying on the mobile browser to open its print dialog immediately.
- Generate a text PDF locally for saving or sharing, with a separate native print action for the full preview.

## v0.3.4 · 2026-12-08

- Print or save PDF from completed Page Scan, Quick Link Check, Full Audit, and Lighthouse reports.
- Print findings without the app controls or separate HubSpot note; printing does not use another check.

## v0.3.3 · 2026-12-08

- Make the hosted app URL-first again with a default single-page scan. No report download or upload is required.
- Keep the eight-second cooldown while exempting Page Scan from the shared daily link-check and audit allowance.
- Preserve optional Lighthouse import, Quick Link Check, and Full Audit.

## v0.3.2 · 2026-12-08

- Make browser-local Lighthouse import the default, with no live URL check required.
- Accept Mobile and Desktop reports and produce a copyable HubSpot note from imported evidence.
- Keep rate-limited Quick Check and Full Audit under optional live URL checks.

## v0.3.1 · 2026-12-08

- Add search and accessibility markup checks to Full Audit, with evidence tied to specific pages.
- Add a mobile review checklist and PageSpeed Insights shortcut for sampled pages.
- Import mobile Lighthouse JSON locally and separate lab measurements from matching field data; show selected findings and screenshots when present.

## v0.3.0 · 2026-12-08

- Add a separate Full Audit mode that samples up to 10 pages from same-site links and a sitemap.
- Report explicit HTTPS errors, redirect downgrades, and verified missing pages with evidence; separate inconclusive checks.
- Rank up to three verified priorities and keep a copyable HubSpot note. Quick Check remains available.

## v0.2.2 · 2026-12-08

- Recognize a contact form on the checked page as a contact route when there is no separate Contact link.
- Show homepage form detection in the report and copied note without implying that submission or delivery was tested.
- Keep confirmed broken contact links actionable even when the homepage has a form.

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
