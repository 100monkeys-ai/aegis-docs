import { expect, test, type Page, type Response } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The browser check. It loads the built site in Chromium and asserts what a
// reader sees: each page loads, has the title and heading its source gives it,
// shows the sidebar and highlighted code, and in-site navigation (sidebar,
// body links, search, back, anchors) lands on the right page without a full
// reload. Expected titles are read from the MDX sources, not typed here.

const contentRoot = join(process.cwd(), 'content', 'docs');
const shotsDir = process.env.BROWSER_CHECK_SHOTS ?? join('test-results', 'screenshots');
mkdirSync(shotsDir, { recursive: true });

// Two or three pages from every section of the navigation, plus the two top-level pages.
const docsPages = [
  '',
  'getting-started',
  'zaru/overview',
  'zaru/chat',
  'zaru/mcp-client-setup',
  'zaru/profiles',
  'zaru/provider-states',
  'zaru-cli/overview',
  'gateway/overview',
  'gateway/quickstart',
  'gateway/authentication',
  'gateway/grpc-api',
  'agents/overview',
  'agents/writing-agents',
  'agents/tool-call-judging',
  'workflows/overview',
  'workflows/human-approvals',
  'workflows/schedules',
  'workflows/workflow-visualization',
  'concepts/agents',
  'concepts/security-model',
  'concepts/tool-approvals',
  'concepts/workload-identity',
  'concepts/provider-state',
  'guides/authentication',
  'guides/team-workspaces-cli',
  'guides/edge-key-rotation',
  'guides/workspace-secrets',
  'guides/start-a-workflow-from-ci',
  'guides/provider-state',
  'architecture/overview',
  'architecture/event-bus',
  'deployment/docker',
  'deployment/caddy-edge-proxy',
  'deployment/podman',
  'reference/cli-capability-matrix',
  'reference/template-syntax',
  'reference/rest-api',
];

function sourceFile(slug: string): string {
  const candidates = slug === '' ? ['index.mdx'] : [`${slug}.mdx`, `${slug}/index.mdx`];
  for (const candidate of candidates) {
    const path = join(contentRoot, candidate);
    if (existsSync(path)) return readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  }
  throw new Error(`no MDX source for docs slug "${slug}" under ${contentRoot}`);
}

function sourceTitle(slug: string): string {
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(sourceFile(slug));
  const line = frontmatter?.[1].split('\n').find((l) => l.startsWith('title:'));
  if (!line) throw new Error(`no title in the frontmatter of docs slug "${slug}"`);
  return line
    .slice('title:'.length)
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2');
}

// The fenced code blocks of a page's source, in order: true where the fence
// names a language (and so must be highlighted), false where it is plain text.
function sourceCodeBlocks(slug: string): boolean[] {
  const blocks: boolean[] = [];
  let inside = false;
  for (const line of sourceFile(slug).split('\n')) {
    const fence = /^\s*```(\S*)/.exec(line);
    if (!fence) continue;
    if (!inside) {
      const lang = fence[1].split('{')[0];
      blocks.push(!['', 'text', 'txt', 'plaintext'].includes(lang));
    }
    inside = !inside;
  }
  return blocks;
}

function slugOf(pathname: string): string {
  return pathname.replace(/^\/docs\/?/, '').replace(/\/$/, '');
}

// Collects every console error, uncaught exception and failed same-origin
// request on a page, so each test can assert there were none.
function watch(page: Page, allowedStatus: (url: string, status: number) => boolean = () => false) {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console error: ${msg.text()} (${msg.location().url})`);
  });
  page.on('pageerror', (err) => problems.push(`uncaught exception: ${err.message}`));
  page.on('requestfailed', (req) => {
    if (!sameOrigin(page, req.url())) return;
    // Next's client fetches each linked page, reads the response headers and
    // cancels the body on purpose before it prefetches the page's segments;
    // Chromium reports that cancel as net::ERR_ABORTED on a fetch. It is not
    // a failed request. Any other failure, and any cancelled document, script,
    // stylesheet or font, is.
    if (req.resourceType() === 'fetch' && req.failure()?.errorText === 'net::ERR_ABORTED') return;
    problems.push(`request failed: ${req.url()} ${req.failure()?.errorText}`);
  });
  page.on('response', (res: Response) => {
    if (sameOrigin(page, res.url()) && res.status() >= 400 && !allowedStatus(res.url(), res.status())) {
      problems.push(`HTTP ${res.status()} for ${res.url()}`);
    }
  });
  return problems;
}

function sameOrigin(page: Page, url: string): boolean {
  const base = test.info().project.use.baseURL;
  return !!base && new URL(url).origin === new URL(base).origin;
}

async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

async function shoot(page: Page, name: string) {
  await settle(page);
  await page.screenshot({
    path: join(shotsDir, `${name}.png`),
    fullPage: true,
    animations: 'disabled',
    caret: 'hide',
  });
}

// Asserts the page on screen is the docs page with this slug.
async function expectDocsPage(page: Page, slug: string) {
  const title = sourceTitle(slug);
  await expect(page).toHaveURL((url) => slugOf(url.pathname) === slug && url.pathname.startsWith('/docs'));
  // The root layout's title template appends the site name.
  await expect(page).toHaveTitle(`${title} | AEGIS Docs`);
  await expect(page.locator('#nd-page h1').first()).toHaveText(title);
  await expect(page.locator('#nd-sidebar')).toBeVisible();
}

// A marker on window survives a client-side navigation and is lost on a full reload.
async function markDocument(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __browserCheck: string }).__browserCheck = 'same-document';
  });
}

async function expectSameDocument(page: Page, step: string) {
  const marker = await page.evaluate(() => (window as unknown as { __browserCheck?: string }).__browserCheck);
  expect(marker, `${step}: the page was fully reloaded instead of navigated in the client`).toBe('same-document');
}

test('home page', async ({ page }) => {
  const problems = watch(page);
  const response = await page.goto('/');
  expect(response?.status()).toBe(200);
  const source = readFileSync(join(process.cwd(), 'app', '(home)', 'page.tsx'), 'utf8');
  const heading = /<h1[^>]*>\s*([^<]+?)\s*<\/h1>/.exec(source)?.[1];
  expect(heading, 'no <h1> found in app/(home)/page.tsx').toBeTruthy();
  await expect(page.locator('h1').first()).toHaveText(heading!);
  await expect(page.locator('a[href="/docs/getting-started"]').first()).toBeVisible();
  await shoot(page, 'home');

  await markDocument(page);
  await page.locator('a[href="/docs/getting-started"]').first().click();
  await expectDocsPage(page, 'getting-started');
  await expectSameDocument(page, 'home -> Get Started');
  expect(problems).toEqual([]);
});

// The landing page names only what runs today, its quick start can be read
// whole, and its main button is filled.
test('home page: the claims, the quick start and the main button', async ({ page }) => {
  const problems = watch(page);
  expect((await page.goto('/'))?.status()).toBe(200);
  const main = page.locator('main');
  const text = await main.innerText();
  for (const claim of ['Firecracker', 'Up to 10 iterations', 'Cedar', 'Swarm']) {
    expect(text, `the landing page claims "${claim}"`).not.toContain(claim);
  }

  const background = (name: string) =>
    main.getByRole('link', { name, exact: true }).evaluate((link) => getComputedStyle(link).backgroundColor);
  expect(await background('Get Started'), 'Get Started has no background of its own').not.toBe(
    await background('Read the Docs'),
  );

  const block = main.locator('pre');
  const lines = (await block.innerText()).split('\n');
  expect(lines, 'the install command starts its line').toContain('curl -fsSL https://get.100monkeys.ai | bash');
  expect(lines.join('\n'), 'stray backticks in the quick start').not.toContain('`');
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const cut = await block.evaluate((pre) => pre.scrollWidth - pre.clientWidth);
    expect(cut, `pixels of the quick start cut off at ${width} px`).toBeLessThanOrEqual(0);
  }
  expect(problems).toEqual([]);
});

for (const slug of docsPages) {
  const name = slug === '' ? 'docs' : `docs-${slug.replaceAll('/', '-')}`;
  test(`docs page /docs/${slug}`, async ({ page }) => {
    const problems = watch(page);
    const response = await page.goto(slug === '' ? '/docs' : `/docs/${slug}`);
    expect(response?.status()).toBe(200);
    await expectDocsPage(page, slug);

    // Code blocks: the page shows one block per fenced block in the source,
    // every block whose fence names a language is coloured token by token,
    // and a page with highlighted code shows more than one token colour.
    const code = await page.evaluate(() => {
      const colours = new Set<string>();
      const tokenised = [...document.querySelectorAll('#nd-page figure.shiki')].map((block) => {
        const spans = [...block.querySelectorAll('pre code span[style*="--shiki-light"]')];
        for (const span of spans) colours.add(getComputedStyle(span).color);
        return spans.length > 0;
      });
      return { tokenised, colours: colours.size };
    });
    const expected = sourceCodeBlocks(slug);
    expect(code.tokenised.length, 'code blocks on the page against fenced blocks in the source').toBe(expected.length);
    expect(code.tokenised, 'highlighted blocks (true) against fences that name a language').toEqual(expected);
    if (expected.includes(true)) expect(code.colours, 'highlighted code shows one colour only').toBeGreaterThan(1);

    await shoot(page, name);
    expect(problems).toEqual([]);
  });
}

// The page template shows the title. The same words as the first heading of
// the text would show it twice, on the page and in its table of contents.
test('no docs page shows its title twice', async ({ request }) => {
  const plain = (html: string) => html.replace(/<[^>]+>/g, '').trim();
  const slugs = readdirSync(contentRoot, { recursive: true, encoding: 'utf8' })
    .filter((path) => path.endsWith('.mdx'))
    .map((path) => path.replaceAll('\\', '/').replace(/(^|\/)index\.mdx$|\.mdx$/, ''));
  expect(slugs.length).toBeGreaterThan(100);
  const twice: string[] = [];
  for (const slug of slugs) {
    const response = await request.get(slug === '' ? '/docs' : `/docs/${slug}`);
    expect(response.status(), slug).toBe(200);
    const headings = [...(await response.text()).matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((h) => plain(h[1]));
    expect(headings.length, `${slug} has a title`).toBeGreaterThan(0);
    if (headings.lastIndexOf(headings[0]) > 0) twice.push(slug);
  }
  expect(twice, 'pages that show their title twice').toEqual([]);
});

// The same for the Markdown behind "Copy Markdown" and /llms-full.txt, where
// Fumadocs writes a heading's id after its words.
test('the Markdown of a docs page names the page once', async ({ request }) => {
  for (const [slug, title] of [
    ['getting-started', 'Getting Started'],
    ['deployment/iam', 'IAM & Identity Federation'],
  ]) {
    const response = await request.get(`/llms.mdx/docs/${slug}`);
    expect(response.status(), slug).toBe(200);
    const headings = (await response.text()).split('\n').filter((line) => line.startsWith(`# ${title}`));
    expect(headings, slug).toEqual([`# ${title}`]);
  }
});

test('in-site navigation', async ({ page }) => {
  const problems = watch(page);
  expect((await page.goto('/docs/agents/overview'))?.status()).toBe(200);
  await expectDocsPage(page, 'agents/overview');
  await settle(page);
  await markDocument(page);

  // 1. A sidebar link.
  await page.locator('#nd-sidebar a[href="/docs/agents/execution"]').click();
  await expectDocsPage(page, 'agents/execution');
  await expectSameDocument(page, 'sidebar link');
  await shoot(page, 'nav-1-sidebar-agents-execution');

  // 2. A link in the body of the page.
  const bodyLink = page.locator('#nd-page .prose a[href^="/docs/"]:not([href*="#"])').first();
  const target = slugOf((await bodyLink.getAttribute('href'))!);
  await bodyLink.click();
  await expectDocsPage(page, target);
  await expectSameDocument(page, 'body link');
  await shoot(page, `nav-2-body-link-${target.replaceAll('/', '-')}`);

  // 3. The browser's back button.
  await page.goBack();
  await expectDocsPage(page, 'agents/execution');
  await expectSameDocument(page, 'back button');

  // 4. A link to an anchor within the page, from the table of contents.
  const tocLink = page.locator('#nd-toc a[href^="#"]').nth(1);
  const hash = (await tocLink.getAttribute('href'))!;
  await tocLink.click();
  await expect(page).toHaveURL((url) => url.pathname === '/docs/agents/execution' && url.hash === hash);
  await expectDocsPage(page, 'agents/execution');
  await expect(page.locator(`[id="${decodeURIComponent(hash.slice(1))}"]`)).toBeInViewport();
  await expectSameDocument(page, 'anchor link');

  // 5. The search dialog.
  // At desktop width the wide search field in the sidebar is the one a reader sees.
  await page.locator('#nd-sidebar button[data-search-full]').click();
  const input = page.getByRole('dialog').getByRole('textbox').or(page.getByRole('dialog').getByRole('combobox'));
  const wanted = sourceTitle('deployment/podman');
  await input.first().fill(wanted);
  // Results are options in a listbox; the page's own result is named by its breadcrumb and title.
  const result = page.getByRole('dialog').getByRole('option', { name: new RegExp(`${wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).first();
  await expect(result).toBeVisible();
  await result.click();
  await expectDocsPage(page, 'deployment/podman');
  await expectSameDocument(page, 'search result');
  await shoot(page, 'nav-5-search-deployment-podman');

  expect(problems).toEqual([]);
});

test('MCP clients connect with OAuth, and are managed on Connected clients', async ({ page }) => {
  const problems = watch(page);
  expect((await page.goto('/docs/zaru/mcp-client-setup'))?.status()).toBe(200);
  await expect(page.locator('#nd-page h2#connect-with-oauth')).toBeVisible();
  await page.locator('#nd-page .prose a[href="/docs/zaru/connected-clients"]').first().click();
  await expectDocsPage(page, 'zaru/connected-clients');
  for (const id of ['workspace-and-profile', 'revoking-a-client', 'when-a-client-is-refused']) {
    await expect(page.locator(`#nd-page h2#${id}`), `section #${id}`).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test('a page that does not exist', async ({ page }) => {
  const missing = '/docs/browser-check-no-such-page';
  // The 404 of the document itself is the expected answer here, and Chromium
  // reports it as a console error; everything else must still load cleanly.
  const problems = watch(page, (url) => new URL(url).pathname === missing);
  const response = await page.goto(missing);
  expect(response?.status()).toBe(404);
  await expect(page.locator('h1').first()).toHaveText('404');
  await expect(page.getByText('This page could not be found.')).toBeVisible();
  await shoot(page, 'not-found');
  expect(problems.filter((p) => !p.includes('status of 404'))).toEqual([]);
});

// Zaru's Vault calls its inference providers page "LLM Providers", so it is
// not read as State Providers: every page naming it says so.
test('the Vault page for inference providers is named LLM Providers', async ({ page }) => {
  for (const slug of ['zaru/vault', 'zaru/chat']) {
    expect((await page.goto(`/docs/${slug}`))?.status()).toBe(200);
    const text = await page.locator('#nd-page').innerText();
    expect(text, `${slug} names the page`).toContain('LLM Providers');
    expect(text, `${slug} still names the page plain Providers`).not.toMatch(
      /The Vault, Providers|The Vault's Providers|(?<!LLM )Providers \(\/vault\/providers\)/,
    );
  }
});

// Cloudflare is connected by signing in from the Connections page, and the
// pages say which permissions a provider state needs on Cloudflare's page.
test('Cloudflare is connected from the Connections page', async ({ page }) => {
  expect((await page.goto('/docs/zaru/vault'))?.status()).toBe(200);
  const vault = await page.locator('#nd-page').innerText();
  expect(vault).toContain('Connect Cloudflare');
  expect(vault).toContain('Load Balancing');
  expect((await page.goto('/docs/zaru/provider-states'))?.status()).toBe(200);
  const states = await page.locator('#nd-page').innerText();
  expect(states).toContain('Connect Cloudflare');
  for (const kind of ['worker_route', 'worker_domain', 'worker_settings', 'pages_project', 'pages_domain']) {
    expect(states, `the kind ${kind}`).toContain(kind);
  }
});

// A provider's key is saved in the workspace that is active when it is
// added, and read there: the pages say where a key is stored and read.
test('an LLM provider key is stored and read in the workspace it was added in', async ({ page }) => {
  expect((await page.goto('/docs/zaru/vault'))?.status()).toBe(200);
  const vault = await page.locator('#nd-page').innerText();
  expect(vault).toContain('is saved in the workspace that is active when you add it');
  expect(vault).toContain('Zaru reads it in that workspace');
  expect((await page.goto('/docs/reference/rest-api'))?.status()).toBe(200);
  const rest = await page.locator('#nd-page').innerText();
  expect(rest).toContain('in the workspace the request acts in');
});

// 2026-12-08: what the platform changed, said where a reader looks for it.
test('the pages say what changed on 2026-12-08', async ({ page }) => {
  expect((await page.goto('/docs/zaru/mcp-client-setup'))?.status()).toBe(200);
  const setup = await page.locator('#nd-page').innerText();
  expect(setup).toContain('client secret');
  expect(setup).toContain('team workspace');
  expect(setup).toContain('as a connection');
  expect(setup).toContain('openid');
  expect((await page.goto('/docs/zaru/provider-states'))?.status()).toBe(200);
  expect(await page.locator('#nd-page').innerText()).toContain('A read the provider refuses');
  expect((await page.goto('/docs/deployment/active-active-cluster'))?.status()).toBe(200);
  expect(await page.locator('#nd-page').innerText()).toContain('host_edge');
});

// A provider state keeps the version of its provider it was stored with, and
// the card of an apply shows what the apply goes through.
test('the pages say which provider version a state keeps and what its card shows', async ({ page }) => {
  for (const [slug, phrases] of [
    ['concepts/provider-state', ['keeps the version of its provider', 'store the state again', 'asks you again on a new card']],
    ['guides/provider-state', ['store the state again']],
    ['reference/configuration-api', ['provider_version', 'asked_again']],
    ['zaru/provider-states', ['keep the version they were saved with', 'a new card']],
  ] as const) {
    expect((await page.goto(`/docs/${slug}`))?.status()).toBe(200);
    const text = await page.locator('#nd-page').innerText();
    for (const phrase of phrases) expect(text, `${slug}: ${phrase}`).toContain(phrase);
  }
});

// Workload identity: the trust a workspace registers, the four changes that
// wait for a person on every call, the routes that list them, and the node
// setting an issuer's audience is built from.
test('workload identity issuers and bindings are documented where a reader looks', async ({ page }) => {
  expect((await page.goto('/docs/concepts/workload-identity'))?.status()).toBe(200);
  const concept = await page.locator('#nd-page').innerText();
  for (const phrase of [
    'repository_id',
    'repository_owner_id',
    'https://github.com/<owner>',
    'workflow_ref',
    'allow_pull_request_refs',
    'kind generic',
  ]) {
    expect(concept, phrase).toContain(phrase);
  }
  expect((await page.goto('/docs/reference/management-tools'))?.status()).toBe(200);
  const tools = await page.locator('#nd-page').innerText();
  for (const tool of [
    'aegis.identity.list',
    'aegis.identity.issuer.put',
    'aegis.identity.issuer.delete',
    'aegis.identity.binding.put',
    'aegis.identity.binding.delete',
  ]) {
    expect(tools, tool).toContain(tool);
  }
  expect((await page.goto('/docs/reference/mcp-tool-reference'))?.status()).toBe(200);
  expect(await page.locator('#nd-page').innerText()).toContain('aegis.identity.binding.put');
  expect((await page.goto('/docs/workflows/human-approvals'))?.status()).toBe(200);
  expect(await page.locator('#nd-page').innerText()).toContain('aegis.identity.issuer.put');
  expect((await page.goto('/docs/reference/rest-api'))?.status()).toBe(200);
  const rest = await page.locator('#nd-page').innerText();
  expect(rest).toContain('/v1/identity/issuers');
  expect(rest).toContain('/v1/identity/bindings');
  expect((await page.goto('/docs/reference/node-config'))?.status()).toBe(200);
  expect(await page.locator('#nd-page').innerText()).toContain('spec.workload_identity');
});

// The token exchange: the request, the answer and every refusal on the REST
// reference, the address the refusal limit keys on in the node
// configuration, and the exchange on the concept page.
test('the workload identity token exchange is documented with every refusal', async ({ page }) => {
  expect((await page.goto('/docs/reference/rest-api'))?.status()).toBe(200);
  const rest = await page.locator('#nd-page').innerText();
  expect(rest).toContain('/v1/identity/token');
  expect(rest).toContain('urn:ietf:params:oauth:grant-type:token-exchange');
  for (const reason of [
    'exchange_malformed',
    'unsupported_token_type',
    'issuer_not_trusted',
    'token_signature_invalid',
    'token_audience_mismatch',
    'token_expired',
    'token_not_yet_valid',
    'token_lifetime_too_long',
    'token_missing_jti',
    'token_replayed',
    'no_binding_matches',
    'pull_request_ref_refused',
    'binding_ambiguous',
    'rate_limited',
    'issuer_keys_unavailable',
    'exchange_unavailable',
  ]) {
    expect(rest, reason).toContain(reason);
  }
  expect((await page.goto('/docs/reference/node-config'))?.status()).toBe(200);
  const config = await page.locator('#nd-page').innerText();
  expect(config).toContain('trusted_proxies');
  expect(config).toContain('CF-Connecting-IP');
  expect(config).toContain('X-Forwarded-For');
  expect((await page.goto('/docs/concepts/workload-identity'))?.status()).toBe(200);
  expect(await page.locator('#nd-page').innerText()).toContain('/v1/identity/token');
});

// The machine read: the route, once per token, and every refusal on the
// REST reference, where a reader of the vault looks, and on the concept page.
test('the workload identity machine read is documented with every refusal', async ({ page }) => {
  expect((await page.goto('/docs/reference/rest-api'))?.status()).toBe(200);
  const rest = await page.locator('#nd-page').innerText();
  expect(rest).toContain('/v1/vault/machine-read');
  for (const reason of [
    'machine_token_invalid',
    'binding_withdrawn',
    'read_malformed',
    'path_not_granted',
    'already_read',
    'secret_not_found',
    'vault_unavailable',
  ]) {
    expect(rest, reason).toContain(reason);
  }
  expect(rest).toContain('Too many calls with this token. Try again in a moment.');
  for (const slug of ['zaru/vault', 'concepts/workload-identity']) {
    expect((await page.goto(`/docs/${slug}`))?.status()).toBe(200);
    const text = await page.locator('#nd-page').innerText();
    expect(text, slug).toContain('/v1/vault/machine-read');
    expect(text, slug).toContain('once');
  }
});
