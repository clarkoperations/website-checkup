# Hosted Website Checkup

This version runs as a Cloudflare Worker on an owner-private ChatGPT Site. Sign in with the ChatGPT account that owns the Site. For the Mac edition and version history, see the [main README](../README.md) and [changelog](../CHANGELOG.md).

## What the report means

- Submit one public page URL. The check samples up to 12 internal page links, prioritizing the contact destination and navigation. HTTP 404 and 410 count as broken; blocked, failed, or inconclusive requests need a manual check.
- The main recommendation uses what the check actually found. A broken contact path or a contact link that is hard to find takes priority. A form-only contact page can be a valid choice: a backup email appears only under **Optional improvement** and never enters the copied HubSpot note.
- The tool reads page markup. It does not render JavaScript, submit forms, verify delivery, or make changes to a website. Review findings before using them in outreach.

## Build and deploy

1. From this directory run `npm run build` followed by `npm test`. No package installation is required.
2. Create an owner-private ChatGPT Site. In this checkout, create `.openai/hosting.json` with your own Site project ID and `d1` set to `LIMITS`. Keep the project ID out of the public repository.
3. Deploy the Worker entry point `dist/server/index.js` with its build output and the SQL migration under `drizzle/`. Keep owner-only access when deploying or rolling back.

The service allows one check every eight seconds and up to 30 checks per UTC day. The database stores only the rate-limit counter, not submitted URLs, contact details, or reports. The optional deployment smoke test is restricted to ClarkOperations.com and disabled unless a separate runtime secret is configured. Never commit that secret, account IDs, or prospect data.
