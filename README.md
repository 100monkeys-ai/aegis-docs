# AEGIS Docs

Public documentation site for the AEGIS Orchestrator, built with [Fumadocs](https://fumadocs.dev) on Next.js and deployed to Cloudflare Pages as a static export.

---

## Local Development

Install dependencies and start the dev server:

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the site. Content lives in `content/docs/` as `.mdx` files.

---

## Building

The site is exported as a fully static site (`output: 'export'` in `next.config.ts`). The build writes to the `out/` directory:

```bash
npm run build
```

To validate TypeScript and MDX types before building:

```bash
npm run types:check
```

---

## Deploying to Cloudflare Pages

### Option 1: Wrangler CLI (recommended for CI / manual deploys)

Requires [Wrangler](https://developers.cloudflare.com/workers/wrangler/install-and-update/) v3+ and a Cloudflare account with Pages access.

```bash
# Install Wrangler globally if not already installed
npm install -g wrangler

# Authenticate with Cloudflare
wrangler login

# Build then deploy
npm run build
wrangler pages deploy
```

`wrangler.toml` is already configured:

```toml
name = "aegis-docs"
compatibility_date = "2025-01-01"
pages_build_output_dir = "out"
```

Wrangler reads these values automatically — no extra flags needed.

### Option 2: Cloudflare Pages Dashboard (Git integration)

1. In the [Cloudflare Dashboard](https://dash.cloudflare.com/), go to **Workers & Pages → Create → Pages → Connect to Git**.
2. Select the `aegis-docs` repository.
3. Set the following build settings:

   | Setting | Value |
   | --- | --- |
   | Framework preset | Next.js (Static HTML Export) |
   | Build command | `npm run build` |
   | Build output directory | `out` |
   | Node.js version | Read from `.nvmrc` (24). Do not set `NODE_VERSION`: the build checks that it runs on the Node `.nvmrc` names |

4. Click **Save and Deploy**.

Subsequent pushes to `main` trigger automatic deployments.

### Option 3: GitHub Actions

Example workflow (`.github/workflows/deploy.yml`):

```yaml
name: Deploy to Cloudflare Pages

on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version-file: .nvmrc
          cache: npm

      - run: npm ci
      - run: npm run build

      - uses: cloudflare/wrangler-action@v3
        with:
          apiToken: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          command: pages deploy out --project-name=aegis-docs
```

Add `CLOUDFLARE_API_TOKEN` (with **Cloudflare Pages: Edit** permission) to the repository secrets.

---

## Addresses Google already crawled

`public/_redirects` sends a former documentation URL to the current page with status 301. That covers a `.mdx` source URL, a slug that moved (`/docs/guides/llm-providers`, `/self-hosting`, `/pricing`, `/deployment/edge-daemon-installation`), and an example filename a crawler resolved against a doc URL (`/docs/workflows/my-pipeline.yaml`).

`functions/_middleware.js` answers 410 for a host path, API route, or placeholder that was never a page (`/usr/local/bin/aegis`, `/v1/workflows`, `/runs/{run_id}`). Those strings stay in the samples. A 301 from one of them onto a doc would publish a false canonical. That file is the only Pages Function. A second file under `functions/` that exports `onRequest` is published as its own route.

Both files are generated from `scripts/search-console-redirects.mjs`. The prebuild check fails when they drift from `content/docs/` or from the Search Console list in that script. Regenerate with:

```bash
node scripts/search-console-redirects.mjs --write
```

Cloudflare Pages reads `functions/` from the repository root, beside `out/`, on the Git deployment. `wrangler pages deploy` from this directory does the same because `wrangler.toml` sets the asset directory.

---

## Project Structure

| Path | Description |
| --- | --- |
| `content/docs/` | All MDX documentation content |
| `content/docs/meta.json` | Top-level navigation order |
| `app/docs/` | Next.js documentation layout and page routes |
| `app/(home)/` | Landing page route group |
| `lib/source.ts` | Fumadocs content source adapter |
| `source.config.ts` | Fumadocs MDX configuration and frontmatter schema |
| `wrangler.toml` | Cloudflare Pages deployment configuration |
| `public/_redirects` | 301s from former documentation URLs to the current page |
| `functions/_middleware.js` | 410 for host paths and API samples that were never pages |

---

## Learn More

- [Fumadocs Documentation](https://fumadocs.dev/docs/mdx)
- [Next.js Documentation](https://nextjs.org/docs)
- [Cloudflare Pages Documentation](https://developers.cloudflare.com/pages/)
