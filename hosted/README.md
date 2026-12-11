# Hosted Website Checkup

This version runs as a Cloudflare Worker on an owner-private ChatGPT Site. Sign in with the ChatGPT account that owns the Site. For the Mac edition and version history, see the [main README](../README.md) and [changelog](../CHANGELOG.md).

## What the report means

- If HTML exceeds 750,000 bytes in Page Scan, the app uses the beginning already received and marks the report partial. It lists contact evidence found there, but does not evaluate the full page or claim anything is missing. Quick Link Check and Full Audit still require complete HTML.

- Page Scan detects link and contact evidence after theme scripts and hidden sections without counting the hidden sections themselves. A missing route in the scan is still a limitation of the checked HTML, not proof visitors cannot contact the business.

- When a sampled address returns 404 or 410, Full Audit identifies up to three sampled pages linking to it and says whether the address appeared in the sitemap. Contact and booking links still take priority. Links outside the sample or hidden in the checked markup are not attributed.

- Full Audit shows which contact options were detected in the sampled HTML. It counts distinct final pages even when multiple links redirect to the same page, and distinguishes clickable phone and email links from details in text. It does not test calls, email delivery, or form submissions.

- Full Audit groups repeated contact links with missing destinations or mismatched labels. An empty destination is a review item because scripts may populate it in a browser. These checks never make a call or send an email.

- Full Audit is a sample, not a sitewide crawl. The report and copied note show when the 10-URL limit is reached, how many discovered URLs were left out, and whether redirects reduced the number of distinct pages inspected. Sitemap discovery is shown separately.

- Full Audit flags contact or booking links that land on the homepage instead of their linked address. The report tells you where the link was found and notes whether the homepage contains an inquiry form. The result is a manual review item, not a broken-link verdict.

- Full Audit lists distinct sampled pages that share a title. Pages with noindex, alternate preferred URLs, and URL variants are excluded from this comparison. This is a review of page HTML, not a prediction of [Google search result titles](https://developers.google.com/search/docs/appearance/title-link).

- Page Scan and Full Audit can flag email or phone fields in detected inquiry forms that use plain text without a keyboard hint. Check on a phone before changing the markup. The HTML [inputmode attribute](https://html.spec.whatwg.org/dev/interaction.html#input-modalities:-the-inputmode-attribute) hints the keyboard without changing validation. No form is submitted.

- Full Audit can lead with **Start here**, one next action drawn from the findings already collected. It gives the URL, labels items that need verification, and omits the panel if there’s no clear action. The full evidence remains below and goes into the report export.

- All modes can flag when a phone or email link’s text contains one simple contact detail but opens a different destination. Differences are review items, not broken-link verdicts. Formatting differences, ambiguous formats, multiple email recipients, and hidden markup do not trigger the check. The report does not repeat the numbers or addresses or test whether either destination works.

- Contact text and links inside templates, fallback markup, HTML hidden attributes, or matching inline hidden styles are not treated as ordinary customer routes. Page Scan can list those contact links separately without claiming whether an interactive menu reveals them. The checker does not evaluate external CSS or script behavior and does not add requests.

- Responses with Cloudflare’s [explicit challenge header](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/challenge-pages/detect-response/) are not analyzed as webpage HTML, even if their HTTP status is 200. Quick Link Check does not count them as reached or broken, and Full Audit shows challenged URLs separately in coverage. The checker stops on the response without trying to solve the challenge or retry it.

- Page Scan counts recognized external iframe declarations for common map, video, form, and scheduling services, including `data-src` placeholders. It can flag frames lacking a title or ARIA labeling attribute; see [W3C’s iframe title guidance](https://www.w3.org/WAI/WCAG21/Techniques/html/H64.html). The checker neither loads those widgets nor measures their speed, tests their forms, or includes their URLs in the report. Unknown providers and frames inserted only by JavaScript may not appear.

- Page Scan checks image-only links and buttons for a name in the existing HTML. It distinguishes these from standalone decorative images and skips controls with text, alt text, a declared label, or other possible naming markup. Findings are browser follow-ups, not screen-reader test results. See [W3C’s functional images guide](https://www.w3.org/WAI/tutorials/images/functional/).

- Full Audit prioritizes a missing page when already-checked HTML links to it as a contact or booking route. It shows the number of sampled source pages and up to three examples with link wording where available. Only sampled destinations with HTTP 404 or 410 qualify. It does not click links in a browser, submit forms, or add requests.

- Full Audit cross-checks the canonical tag (the page’s preferred URL for search) against exact final URLs already sampled. It reports observed HTTP 404/410 or an explicit noindex directive at the target. It does not request new URLs, treat a blocked or unsampled target as broken, or determine what Google actually indexed. See [Google’s canonical URL guide](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls).

- Full Audit groups identical HTML findings and lists every affected page in the sample. Repeated findings no longer take multiple top-priority slots. Different settings or page responses remain separate, and grouping does not imply the pages share a root cause. The report and PDF show each group; the copied summary includes priority groups and up to three grouped manual findings.

- Page Scan and Full Audit flag explicit viewport settings that can restrict mobile zoom, such as `user-scalable=no` or `maximum-scale=1.5`. The report shows the directive, not how a specific browser behaves. See [W3C's viewport zoom rule](https://www.w3.org/WAI/standards-guidelines/act/rules/b4f0c3/). No extra requests are made.

- Phone and email links count only when their markup contains a plausible destination. Placeholder links are flagged for browser review, and the tool does not test if the destination connects or receives email. The added evidence uses the existing page response.

- Page Scan leads with **Start here**, one next step and the evidence for it. A browser follow-up is not a confirmed defect, and the report can say no priority was found. The same summary appears in copied notes and PDF exports.

- Page Scan reads supported business and organization telephone or email values in the existing page’s JSON-LD. It labels those as metadata, not as proof customers can see or use them. No extra requests are sent.

- Add an optional observation beneath a report. Copy and PDF output label it separately from automated evidence. It stays in this tab and clears after the next successful check.
- Page Scan checks whether contact and booking jump links match targets in the same HTML. Missing targets are a prompt to confirm in a browser because scripts can open a form or add the target. This does not use an additional request.

- Page Scan checks social share metadata and explicit image dimensions in the same HTML response. It does not fetch images, render a social card, or measure layout shift. An anonymous form or embed is shown as something to verify, not a confirmed contact path. Page Scan still uses no daily audit allowance.

- In **Quick Link Check**, submit one public page URL. The check samples up to 12 internal page links, prioritizing the contact destination and navigation. HTTP 404 and 410 count as broken; blocked, failed, or inconclusive requests need a manual check.
- The Quick Link Check recommendation uses what the check actually found. A broken contact destination takes priority. The tool recognizes plain-text email addresses and common formatted phone numbers as well as clickable links. A contact form on the checked page counts even without a separate Contact link. The check does not submit forms or verify delivery. It asks for a browser check when it cannot verify a contact route and never recommends adding contact information just because it was not detected.
- The tool reads page markup. It does not render JavaScript, submit forms, verify delivery, or make changes to a website. Review findings before using them in outreach.

## Build and deploy

1. From this directory run `npm run build` followed by `npm test`. No package installation is required.
2. Create an owner-private ChatGPT Site. In this checkout, create `.openai/hosting.json` with your own Site project ID and `d1` set to `LIMITS`. Keep the project ID out of the public repository.
3. Deploy the Worker entry point `dist/server/index.js` with its build output and the SQL migration under `drizzle/`. Keep owner-only access when deploying or rolling back.

The service allows one web check every eight seconds. Quick link checks and Full Audits share up to 30 runs per UTC day; Page Scan does not count against that allowance. The database stores only the rate-limit counter, not submitted URLs, contact details, or reports. The optional deployment smoke test is restricted to ClarkOperations.com and disabled unless a separate runtime secret is configured. Never commit that secret, account IDs, or prospect data.

## Full Audit

Select **Full audit** to sample the entered page, homepage, and representative same-site links, up to 10 HTML pages. It prioritizes service, booking, and contact links, uses `/sitemap.xml` when available, and reads at most one child from a sitemap index. The audit lists the URLs it checked, ranks up to three verified findings, separates inconclusive responses, and generates a copyable note. It checks HTTPS first, does not follow downgrades to HTTP or redirects outside the submitted site, and distinguishes explicit certificate or proxy TLS errors from generic connection failures. It does not independently inspect the certificate chain, run a browser automatically, verify search indexing, or submit forms.

### Search and accessibility evidence

Full Audit checks titles, descriptions, explicit noindex directives, canonical links, viewport metadata, language, and missing image alt attributes on sampled HTML. Evidence comes from the checked HTML and response headers; inconclusive observations go under manual review.

### Mobile review and performance

Select a sampled page, open it on a phone using the manual checklist, or open PageSpeed Insights in the current tab with that public URL. To keep the report open or work around app browser restrictions, copy the PageSpeed link and paste it into another tab. If clipboard access is blocked, the link is selectable. Export a Mobile or Desktop Lighthouse report as JSON in Chrome DevTools and use the optional import panel to review lab measurements, selected accessibility findings, and the mobile screenshot when available. Matching page-level visitor data is shown separately if included. The file is read locally, not uploaded or retained. A live URL check is not required and importing does not count toward the daily live-check cap. The imported findings can be copied into a HubSpot note. The app does not provision or use a PageSpeed API key or click a prospect's menu or forms.

## Page Scan (default)

Paste a public URL and choose Scan page. The app reads that page over HTTPS, following supported same-site redirects, and reports contact signals, HTML metadata, and discovered links without visiting them or checking a sitemap. It uses no daily audit allowance, no uploaded file, and no external performance API. The shared eight-second cooldown still applies.

- **Page evidence:** groups forms, booking/contact links, phone, and email in one finding. Looks for common street-address and opening-hours patterns in the page text or structured data. A missing signal is not proof that the information is absent or needed.
- **Verified priorities:** up to three supported by the checked response or HTML. Identifies standard form fields missing an associated label, ARIA label, or other checked fallback; explicitly hidden fields are excluded. It does not invent a priority fix on pages with no verified issues.
- **Manual review:** shows examples of vague buttons or links and very generic page titles or main headings. Context can make these appropriate. The scan does not render scripts, test visual layout or speed, visit links, submit forms, or verify accessibility compliance.

## Print or save a completed report

Choose **Print / Save PDF** on either a completed URL check or an imported Lighthouse result. An in-app preview opens even when the browser cannot open its print dialog. **Save PDF** downloads a browser-generated text PDF, and **Share PDF** appears when the browser supports sharing files. **Print preview** invokes the browser's print dialog and can include any imported screenshot. Collapsed findings are expanded, and the app controls and separate HubSpot note are excluded. Export does not use another check or upload report contents.
