# Clark Operations Website Checkup

A first-pass tool for turning one public page URL into a factual, editable HubSpot note. The source is public; the hosted app is owner-only, and the Mac edition runs on your computer. Neither edition changes WordPress, connects to HubSpot, or sends outreach.

- **[Open the hosted playtest](https://clark-operations-website-checkup.foggypeony1024.chatgpt.site/)** (owner-only).
- **Hosted edition:** see [hosted setup, current behavior, and limits](hosted/).
- **Mac edition:** follow the steps below. The local edition uses the original simpler recommendation logic.
- **Hosted version:** [0.4.17](VERSION). The hosted app includes a separate Full Audit mode for sampled HTTPS, redirects, availability, and basic search and accessibility evidence that groups identical page findings, plus a URL-first Page Scan and optional Lighthouse import. Page Scan checks contact routes, form, image-control, and embed labels, mobile zoom restrictions, vague calls to action, generic headings, local business signals, social-preview tags, and image sizing on one page without consuming the daily link-check and audit allowance. Add an optional observation to the HubSpot note and PDF without a live check. Completed reports open a print preview and offer a browser-generated text PDF.
- Full Audit also flags preferred search URLs that return 404/410 or declare noindex when those destinations are already in the sample.
- Full Audit prioritizes contact and booking links that lead to a sampled 404/410 page and shows where the links were found.
- Page Scan and Full Audit distinguish explicit browser challenges from page content, and Full Audit reports how many URLs it actually read.
- Contact findings separate routes in hidden or fallback markup from ordinary page evidence.
- Reports flag clear discrepancies between the contact details printed in link text and the linked phone or email destination.
- Full Audit leads with one evidence-backed starting point when there’s a clear action to take.
- **Version history:** see [CHANGELOG.md](CHANGELOG.md).

## Run on a Mac

1. Unzip the folder. In Terminal, use `cd` followed by the folder path (you can type `cd ` and drag the folder into Terminal).
2. Run `python3 checkup.py` (requires Python 3.10+; no packages or API keys).
3. Open **http://127.0.0.1:8765**. Paste a URL and choose **Run check**.
4. Open the prospect’s contact path on your phone, confirm any flagged link, then review and copy the note into HubSpot. Press Control+C in Terminal to stop the app.

Command line: `python3 checkup.py clarkoperations.com`

Tests: `python3 -m unittest -v`

## What this checks

- Contact or consultation links in the landing page HTML, with a hint if found in header/navigation markup.
- Clickable phone and email links. It does not validate phone numbers, email delivery, or forms.
- Up to 12 distinct same-site page links from the landing page, prioritizing contact and navigation links. Actual HTTP 404/410 responses count as broken; other errors and timeouts need manual review. It does not inspect every page or detect soft 404s.
- An editable note that distinguishes results from a suggested next step. No quality score and no automatic pitch.

The tool does not render JavaScript or judge the real mobile layout. It skips query-string URLs, common account/checkout routes, downloads and off-site links. The local web page listens only on loopback and rejects other origins. Fetches resolve and check public IPs on each redirect and send no cookies or credentials. Inputs and reports aren’t saved by the tool; websites still see routine web requests from your connection. Do not deploy this local-only app to public hosting as-is.

This public repository contains only source and tests. Keep prospect lists, notes, and credentials out of GitHub.

