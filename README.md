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

### YAML examples

Every YAML example says what it is on its fence, so that a check can hand it to the parser that will read it. A reader never sees the mark:

````md
```yaml example=workflow
```yaml example=excerpt reason="part of an agent manifest"
````

The marks are listed at the top of `scripts/examples.mjs`. After `npm ci`, `npm run examples:check` names every example with no mark, or with one that is not true.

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

## Deploy

The site ships from GitHub Actions on this repository to the Cloudflare Pages project `aegis-docs`, which serves docs.100monkeys.ai.

1. **Browser Check** (`.github/workflows/browser-check.yml`) builds `out/` and runs the browser check. On a push to `main` where every step passed, it keeps `out/` as the artifact `site` for 7 days.
2. **Deploy** (`.github/workflows/deploy.yml`) runs when that check completes. It checks out the same commit, for `functions/` and `wrangler.toml`, downloads `site`, and runs `wrangler pages deploy out` with a pinned wrangler version from the repository root. So the bytes that go live are the bytes that were checked.
3. It deploys only a push run that succeeded, and only while its commit is still the head of `main`. One deploy runs at a time, so an older run cannot replace a newer site. Afterwards it checks that the live sitemap is this build's and that every page in it answers 200. It writes the deployment URL and the commit to the job summary.

It needs the repository secret `CLOUDFLARE_API_TOKEN`, a token with **Cloudflare Pages: Edit**, and the repository variable `CLOUDFLARE_ACCOUNT_ID`. If either is missing, the job fails and names it.

To deploy by hand, for example to redeploy the head of `main`, run:

```bash
gh workflow run deploy.yml -f ref=main
```

`ref` may also be a commit sha. Either way it deploys only when the latest Browser Check push run at that commit succeeded, its `site` artifact is still kept, and the commit is the head of `main`.

---

## Addresses Google already crawled

`public/_redirects` sends a former documentation URL to the current page with status 301. That covers a `.mdx` source URL, a slug that moved (`/docs/guides/llm-providers`, `/self-hosting`, `/pricing`, `/deployment/edge-daemon-installation`), and an example filename a crawler resolved against a doc URL (`/docs/workflows/my-pipeline.yaml`).

`functions/_middleware.js` answers 410 for a host path, API route, or placeholder that was never a page (`/usr/local/bin/aegis`, `/v1/workflows`, `/runs/{run_id}`). Those strings stay in the samples. A 301 from one of them onto a doc would publish a false canonical. That file is the only Pages Function. A second file under `functions/` that exports `onRequest` is published as its own route.

Both files are generated from `scripts/search-console-redirects.mjs`. The prebuild check fails when they drift from `content/docs/` or from the Search Console list in that script. Regenerate with:

```bash
node scripts/search-console-redirects.mjs --write
```

`wrangler pages deploy` builds `functions/` from the directory it runs in, so the deploy runs it from the repository root, beside `out/`.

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
