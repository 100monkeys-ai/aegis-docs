// Google Search Console audit 2026-12-09 listed 404s on docs.100monkeys.ai.
//
// Two different kinds of URL are in that list, and they are not handled
// the same way:
//
// - A former documentation page (a .mdx source URL, a slug that moved,
//   or an example filename a crawler resolved against a doc URL) redirects
//   301 to the page that documents it. public/_redirects is copied into the
//   static export and Cloudflare Pages applies it.
// - A host path, API route, or placeholder that was never a page (the
//   strings inside command and config samples) answers 410 from
//   functions/_middleware.js, so a crawler drops it instead of retrying a 404.
//   Those paths stay in the samples. Redirecting /dev/null at a doc would
//   publish a false canonical.
//
// Usage:
//   node scripts/search-console-redirects.mjs --write
//   node scripts/search-console-redirects.mjs --check
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const redirectsFile = path.join(root, 'public', '_redirects');
const functionsDir = path.join(root, 'functions');
const middlewareFile = path.join(functionsDir, '_middleware.js');

// Paths from the audit that were pages, or example filenames resolved
// against a documentation URL. The value is the current page.
const legacy = [
  ['/self-hosting', '/docs/deployment/infrastructure'],
  ['/pricing', '/docs/zaru/pricing'],
  ['/api-docs', '/docs/gateway/management-api'],
  ['/deployment/edge-daemon-installation', '/docs/deployment/edge-daemon-installation'],
  ['/docs/guides/llm-providers', '/docs/deployment/llm-providers'],
  ['/docs/guides/building-workflows', '/docs/workflows/building-workflows'],
  ['/docs/guides/building-swarms', '/docs/workflows/building-swarms'],
  ['/docs/guides/deploying-agents', '/docs/agents/deploying-agents'],
  ['/docs/guides/local-testing', '/docs/agents/local-testing'],
  ['/docs/guides/configuring-tools', '/docs/agents/configuring-tools'],
  ['/docs/guides/creating-agents', '/docs/agents/writing-agents'],
  ['/docs/deployment/artifacts', '/docs/deployment/configuring-storage'],
  ['/docs/deployment/artifacts/', '/docs/deployment/configuring-storage'],
  ['/docs/agents/agents', '/docs/agents/overview'],
  ['/docs/agents/agents/', '/docs/agents/overview'],
  ['/docs/agents/my-agent/agent.yaml', '/docs/reference/agent-manifest'],
  ['/docs/reference/my-agent.yaml', '/docs/reference/agent-manifest'],
  ['/agent.yaml', '/docs/reference/agent-manifest'],
  ['/docs/workflows/my-workflow.yaml', '/docs/workflows/overview'],
  ['/docs/workflows/my-pipeline.yaml', '/docs/workflows/building-workflows'],
  ['/docs/deployment/backups/all-databases.sql', '/docs/deployment/backup-restore'],
  ['/docs/deployment/backups/pre-upgrade.sql', '/docs/deployment/upgrade-procedures'],
  ['/docs/deployment/backups/seaweedfs-master-', '/docs/deployment/backup-restore'],
  ['/docs/deployment/backups/seaweedfs-volume-', '/docs/deployment/backup-restore'],
  ['/docs/guides/backups/aegis-', '/docs/deployment/backup-restore'],
  ['/docs/guides/backups/seaweedfs-filer-', '/docs/deployment/backup-restore'],
  // Kept from the 2026-10-22 redirect file. These slugs moved before that
  // audit and are not repeated in the 2026-12-09 list.
  ['/docs/architecture/seal.mdx', '/docs/gateway/seal-protocol'],
  ['/docs/architecture/seal', '/docs/gateway/seal-protocol'],
  ['/docs/architecture/smcp', '/docs/gateway/seal-protocol'],
  ['/docs/concepts/execution', '/docs/agents/execution'],
  ['/docs/concepts/validation', '/docs/agents/validation'],
  ['/docs/guides/cicd-pipelines', '/docs/workflows/cicd-pipelines'],
  ['/docs/guides/disaster-recovery', '/docs/deployment/disaster-recovery'],
  ['/docs/guides/multi-tenancy', '/docs/deployment/multi-tenancy'],
  ['/docs/guides/validation', '/docs/agents/validation-guide'],
  ['/docs/guides/workflow-visualization', '/docs/workflows/workflow-visualization'],
];

// Host paths, product routes, and placeholders from the same audit.
// Never pages on this host.
const gonePaths = [
  '/usr/local/bin/aegis',
  '/ai/v1',
  '/metrics',
  '/workspace/input',
  '/var/lib/grafana',
  '/var/lib/postgresql/data',
  '/openbao/data',
  '/dev/fuse',
  '/app/data',
  '/prometheus',
  '/loki',
  '/workspace/report.pdf',
  '/backups/aegis-',
  '/dashboard/executions',
  '/runs/{run_id}',
  '/n',
  '/dashboard',
  '/v1/workflows/executions/{execution_id}',
  '/shared',
  '/users',
  '/usr/local/bin',
  '/var/lib/aegis/local-volumes',
  '/mnt/fast-nvme/llama-weights',
  '/workspace/pipeline/input',
  '/workspace/weights',
  '/workspace/shared-data',
  '/usr/local/bin/aegis-seal-gateway',
  '/usr/sbin/nologin',
  '/etc/aegis/seal-gateway.env',
  '/etc/aegis/seal-gateway-config.yaml',
  '/dev/kvm',
  '/path/to/signer-private.pem',
  '/v1/specs',
  '/v1/invoke',
  '/v1/security-contexts',
  '/v1/workflows',
  '/admin/workflows',
  '/dashboard/workflows',
  '/workspace/params.json',
  '/proc',
  '/admin/agents',
  '/usr/local/bin/aegis-bootstrap',
  '/workspace/output.json',
  '/var/lib/aegis',
  '/workspace/datasets',
  '/dev/null',
  '/workspace/cache',
  '/agent/output_schema.json',
  '/workspace/result.json',
  '/workshop',
  '/cli-tools',
  '/specs',
  '/tmp/aegis.out',
  '/aegis.v1.InnerLoop/Generate',
  '/data/gateway.db',
  '/v1/cli-tools',
  '/etc',
  '/workspace/previous',
  '/workspace/reference',
  '/tmp/aegis.err',
  '/agent',
  '/aegis/volumes/{tenant_id}/{volume_id}',
  '/events',
  '/etc/aegis',
  '/agent/schema.json',
  '/v1/cli-tools/{name}',
  '/data/shared_llm_weights',
  '/podman',
  '/if',
  '/tmp',
  '/data',
  '/tmp/aegis-backup.dump',
  '/v1/workflows/executions/{execution_id}/signal',
  '/proc/cpuinfo',
  '/workspace/{label}',
  '/v1/dispatch-gateway',
  '/dashboard/agents',
];

// Every URL in audits/google-search-console-audit-20261209, path only.
const auditPaths = [
  '/self-hosting',
  '/docs/zaru/memory.mdx',
  '/docs/deployment/llm-providers.mdx',
  '/ai/v1',
  '/docs/reference/cli-capability-matrix.mdx',
  '/docs/agents/my-agent/agent.yaml',
  '/usr/local/bin/aegis',
  '/docs/getting-started.mdx',
  '/docs/agents/configuring-tools.mdx',
  '/docs/guides/llm-providers',
  '/docs/guides/building-workflows',
  '/metrics',
  '/docs/deployment/configuring-storage.mdx',
  '/workspace/input',
  '/docs/reference/metrics.mdx',
  '/docs/zaru/live-mode.mdx',
  '/var/lib/grafana',
  '/var/lib/postgresql/data',
  '/pricing',
  '/openbao/data',
  '/dev/fuse',
  '/app/data',
  '/docs/agents/agents-as-functions.mdx',
  '/prometheus',
  '/loki',
  '/docs/concepts/workflows.mdx',
  '/workspace/report.pdf',
  '/backups/aegis-',
  '/docs/workflows/schedules.mdx',
  '/docs/concepts/cortex-integration.mdx',
  '/docs/concepts/security-model.mdx',
  '/docs/zaru/the-architect.mdx',
  '/docs/zaru/execute-mode.mdx',
  '/docs/architecture/event-bus.mdx',
  '/docs/zaru/mcp-client-setup.mdx',
  '/docs/gateway/overview.mdx',
  '/docs/reference/my-agent.yaml',
  '/docs/gateway/authoring-workflows.mdx',
  '/docs/gateway/seal-protocol.mdx',
  '/docs/concepts/edge-security.mdx',
  '/docs/reference/releases.mdx',
  '/dashboard/executions',
  '/runs/{run_id}',
  '/docs/deployment/artifacts/',
  '/n',
  '/dashboard',
  '/docs/deployment/backups/seaweedfs-master-',
  '/docs/deployment/backups/seaweedfs-volume-',
  '/docs/deployment/firecracker.mdx',
  '/docs/reference/sdk-python.mdx',
  '/v1/workflows/executions/{execution_id}',
  '/shared',
  '/docs/guides/building-swarms',
  '/users',
  '/docs/deployment/secrets.mdx',
  '/docs/gateway/api-explorer.mdx',
  '/docs/zaru/overview.mdx',
  '/docs/agents/validation-guide.mdx',
  '/docs/agents/creating-agents-ui.mdx',
  '/docs/agents/execution.mdx',
  '/docs/workflows/building-workflows.mdx',
  '/usr/local/bin',
  '/docs/deployment/edge-daemon-installation.mdx',
  '/docs/agents/dispatch-protocol.mdx',
  '/deployment/edge-daemon-installation',
  '/docs/guides/authentication.mdx',
  '/docs/deployment/production-hardening.mdx',
  '/var/lib/aegis/local-volumes',
  '/api-docs',
  '/docs/architecture/storage-backends.mdx',
  '/mnt/fast-nvme/llama-weights',
  '/workspace/pipeline/input',
  '/workspace/weights',
  '/workspace/shared-data',
  '/usr/local/bin/aegis-seal-gateway',
  '/docs/deployment/container-registry.mdx',
  '/docs/deployment/docker.mdx',
  '/usr/sbin/nologin',
  '/etc/aegis/seal-gateway.env',
  '/etc/aegis/seal-gateway-config.yaml',
  '/docs/guides/deploying-agents',
  '/docs/reference/standard-runtime-registry.mdx',
  '/dev/kvm',
  '/docs/workflows/creating-workflows-ui.mdx',
  '/docs/gateway/troubleshooting.mdx',
  '/docs/gateway/grpc-api.mdx',
  '/path/to/signer-private.pem',
  '/docs/concepts/observability.mdx',
  '/v1/specs',
  '/v1/invoke',
  '/v1/security-contexts',
  '/v1/workflows',
  '/docs/deployment/backups/all-databases.sql',
  '/docs/deployment/disaster-recovery.mdx',
  '/admin/workflows',
  '/dashboard/workflows',
  '/docs/gateway/deployment.mdx',
  '/docs/agents/importing-skills.mdx',
  '/docs/agents/overview.mdx',
  '/docs/guides/backups/seaweedfs-filer-',
  '/docs/reference/sdk-typescript.mdx',
  '/workspace/params.json',
  '/docs/guides/edge-key-rotation.mdx',
  '/proc',
  '/admin/agents',
  '/docs/gateway/integration-with-aegis.mdx',
  '/usr/local/bin/aegis-bootstrap',
  '/workspace/output.json',
  '/docs/reference/edge-config.mdx',
  '/docs/guides/edge-fleet-operations.mdx',
  '/docs/deployment/caddy-edge-proxy.mdx',
  '/docs/workflows/overview.mdx',
  '/var/lib/aegis',
  '/workspace/datasets',
  '/docs/gateway/ephemeral-cli-tools.mdx',
  '/dev/null',
  '/workspace/cache',
  '/agent/output_schema.json',
  '/workspace/result.json',
  '/workshop',
  '/cli-tools',
  '/docs/zaru/the-workshop.mdx',
  '/specs',
  '/docs/guides/local-testing',
  '/tmp/aegis.out',
  '/aegis.v1.InnerLoop/Generate',
  '/data/gateway.db',
  '/v1/cli-tools',
  '/etc',
  '/workspace/previous',
  '/docs/deployment/observability.mdx',
  '/workspace/reference',
  '/tmp/aegis.err',
  '/agent',
  '/aegis/volumes/{tenant_id}/{volume_id}',
  '/events',
  '/docs/agents/deploying-agents.mdx',
  '/docs/deployment/backups/pre-upgrade.sql',
  '/docs/guides/management-via-mcp.mdx',
  '/agent.yaml',
  '/etc/aegis',
  '/agent/schema.json',
  '/docs/workflows/workflow-visualization.mdx',
  '/docs/agents/local-testing.mdx',
  '/docs/gateway/concepts.mdx',
  '/docs/agents/agents/',
  '/v1/cli-tools/{name}',
  '/docs/concepts/secrets-and-identity.mdx',
  '/data/shared_llm_weights',
  '/podman/',
  '/if',
  '/tmp',
  '/data',
  '/docs/deployment/profiles.mdx',
  '/tmp/aegis-backup.dump',
  '/v1/workflows/executions/{execution_id}/signal',
  '/docs/concepts/seal-gateway.mdx',
  '/proc/cpuinfo',
  '/docs/workflows/my-workflow.yaml',
  '/docs/workflows/my-pipeline.yaml',
  '/docs/architecture/overview.mdx',
  '/workspace/{label}',
  '/v1/dispatch-gateway',
  '/docs/guides/backups/aegis-',
  '/dashboard/agents',
  '/docs/workflows/swarms.mdx',
  '/docs/agents/tool-call-judging.mdx',
  '/docs/guides/configuring-tools',
  '/docs.mdx',
];

const walk = (dir, out) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.mdx')) out.push(full);
  }
  return out;
};

const pageFile = (urlPath) => {
  if (urlPath === '/docs') return path.join(root, 'content', 'docs', 'index.mdx');
  if (!urlPath.startsWith('/docs/')) return null;
  return path.join(root, 'content', 'docs', `${urlPath.slice('/docs/'.length)}.mdx`);
};

const mdxRules = () => {
  const docs = path.join(root, 'content', 'docs');
  const rules = [];
  for (const file of walk(docs, []).sort()) {
    const rel = path.relative(docs, file).split(path.sep).join('/');
    if (rel === 'index.mdx') {
      rules.push(['/docs.mdx', '/docs']);
      rules.push(['/docs/index.mdx', '/docs']);
      continue;
    }
    const source = `/docs/${rel}`;
    const target = source.slice(0, -'.mdx'.length);
    rules.push([source, target]);
  }
  return rules;
};

const redirectRules = () => {
  const rules = [...legacy, ...mdxRules()];
  const seen = new Set();
  for (const [source] of rules) {
    if (seen.has(source)) throw new Error(`duplicate redirect source ${source}`);
    seen.add(source);
    if (source.includes(':') || source.includes('*')) {
      throw new Error(`redirect source ${source} uses a Cloudflare placeholder character`);
    }
  }
  return rules;
};

const redirectsText = (rules) => {
  const lines = [
    '# Generated by scripts/search-console-redirects.mjs. Do not edit by hand.',
    '# Former documentation URLs. Cloudflare Pages applies this file before the static asset.',
    '# Host paths that were never pages are answered 410 by functions/_middleware.js.',
    ...rules.map(([source, target]) => `${source} ${target} 301`),
    '',
  ];
  return lines.join('\n');
};

const middlewareText = () => {
  const body = gonePaths.map((item) => `  ${JSON.stringify(item)},`).join('\n');
  return `// Generated by scripts/search-console-redirects.mjs. Do not edit by hand.
// The only file in functions/. Cloudflare Pages publishes every onRequest
// export under this directory as its own route.

const gonePaths = [
${body}
];

const gone = new Set(gonePaths);

const isGone = (pathname) => {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = pathname;
  }
  if (decoded.length > 1 && decoded.endsWith('/')) decoded = decoded.slice(0, -1);
  return gone.has(decoded);
};

export async function onRequest(context) {
  if (isGone(new URL(context.request.url).pathname)) {
    return new Response('This path is not a documentation page.\\n', {
      status: 410,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'public, max-age=86400',
        'x-robots-tag': 'noindex',
      },
    });
  }
  return context.next();
}
`;
};

const stripSlash = (value) => (value.length > 1 && value.endsWith('/') ? value.slice(0, -1) : value);

const problems = [];
const expect = (ok, message) => {
  if (!ok) problems.push(message);
};

const rules = redirectRules();
const redirectFrom = new Map(rules);
const gone = new Set(gonePaths);

for (const [source, target] of rules) {
  const file = pageFile(target);
  expect(file !== null && readFileSync(file, 'utf8').length > 0, `${source} redirects to ${target}, which is not a content page`);
  expect(!gone.has(stripSlash(source)), `${source} is both a redirect and a 410`);
}

for (const source of gone) {
  expect(!source.endsWith('/'), `gone path ${source} should be stored without a trailing slash`);
  expect(pageFile(source) === null, `gone path ${source} collides with a documentation URL`);
}

const classified = new Set();
for (const source of auditPaths) {
  expect(!classified.has(source), `audit path listed twice: ${source}`);
  classified.add(source);
  const redirected = redirectFrom.has(source) || redirectFrom.has(stripSlash(source));
  const removed = gone.has(stripSlash(source));
  expect(redirected !== removed, `${source} must be exactly one of redirect or 410`);
  expect(redirected || removed, `${source} is in the audit and is neither a redirect nor a 410`);
}

// One entry per URL on audits/google-search-console-audit-20261209.
expect(auditPaths.length === 169, `expected 169 audit paths, found ${auditPaths.length}`);

const mode = process.argv[2];
if (mode === '--write') {
  writeFileSync(redirectsFile, redirectsText(rules));
  writeFileSync(middlewareFile, middlewareText());
  for (const name of readdirSync(functionsDir)) {
    if (name !== '_middleware.js') rmSync(path.join(functionsDir, name));
  }
  console.log(`wrote ${rules.length} redirects and ${gonePaths.length} gone paths`);
} else if (mode === '--check') {
  expect(readFileSync(redirectsFile, 'utf8') === redirectsText(rules), 'public/_redirects is stale; run with --write');
  expect(readFileSync(middlewareFile, 'utf8') === middlewareText(), 'functions/_middleware.js is stale; run with --write');
  const extra = readdirSync(functionsDir).filter((name) => name !== '_middleware.js');
  expect(extra.length === 0, `functions/ must contain only _middleware.js, found ${extra.join(', ')}`);

  const probeDir = mkdtempSync(path.join(tmpdir(), 'search-console-gone-'));
  const probe = path.join(probeDir, 'middleware.mjs');
  writeFileSync(probe, readFileSync(middlewareFile, 'utf8'));
  try {
    const { onRequest } = await import(pathToFileURL(probe).href);
    const next = async () => new Response('next', { status: 200 });
    const goneResponse = await onRequest({
      request: new Request('https://docs.100monkeys.ai/usr/local/bin/aegis'),
      next,
    });
    expect(goneResponse.status === 410, `middleware status for a host path was ${goneResponse.status}`);
    const placeholder = await onRequest({
      request: new Request('https://docs.100monkeys.ai/runs/%7Brun_id%7D'),
      next,
    });
    expect(placeholder.status === 410, `middleware status for an encoded placeholder was ${placeholder.status}`);
    const page = await onRequest({
      request: new Request('https://docs.100monkeys.ai/docs/getting-started'),
      next,
    });
    expect(page.status === 200, `middleware status for a real page was ${page.status}`);
    const markdown = await onRequest({
      request: new Request('https://docs.100monkeys.ai/llms.mdx/docs/getting-started'),
      next,
    });
    expect(markdown.status === 200, `middleware status for the markdown route was ${markdown.status}`);
  } finally {
    rmSync(probeDir, { recursive: true, force: true });
  }
} else {
  console.error('usage: node scripts/search-console-redirects.mjs --write|--check');
  process.exit(1);
}

if (problems.length > 0) {
  console.error(`search-console redirects: ${problems.length} problem(s)`);
  for (const problem of problems) console.error(`- ${problem}`);
  process.exit(1);
}

if (mode === '--check') {
  console.log(
    `search-console redirects: ${rules.length} redirects, ${gonePaths.length} gone paths, ${auditPaths.length} audit URLs classified`,
  );
}
