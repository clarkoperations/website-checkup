# Hosted Website Checkup

The hosted version runs as a Cloudflare Worker through an owner-private ChatGPT Site. It uses the Site sign-in identity and a D1 binding named `LIMITS`; it does not store submitted URLs or reports. Keep the deployment private.

Run `npm run build` and `npm test` from this directory. For a new deployment create your own private Site, use its project ID in `.openai/hosting.json` with `d1` set to `LIMITS`, and deploy the Worker build from `dist/server/index.js` with the included migration. Do not put Site account IDs, credentials, test keys, or prospect notes in a commit. The optional deployment smoke-test key must be configured as a runtime secret, not source code.

The original Mac tool remains available in the repository root.
