// scripts/rest-routes-check.mjs reads the orchestrator's routes from its
// source and the API pages' routes from their text, and says where they
// differ. These tests give it small samples of both.
//
// Usage: node --test scripts/rest-routes-check.test.mjs   (npm run scripts:test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INTERNAL,
  MAY_FOLLOW,
  PAGES,
  coreRoutes,
  differences,
  handlerModules,
  pageRoutes,
  report,
  routesOf,
} from './rest-routes-check.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ROUTER = `
use crate::daemon::handlers::agents::{get_agent_handler, list_agents_handler};
use crate::daemon::handlers::volumes::{volumes_router, VolumesState};
pub(crate) fn create_router() -> Router {
    let router = Router::new()
        // .route("/v1/removed", get(removed_handler))
        .route(
            "/v1/agents",
            post(deploy_agent_handler).get(list_agents_handler),
        )
        .route("/v1/agents/{id}", get(get_agent_handler))
        .merge(
            Router::new()
                .route("/v1/billing/prices", get(list_prices_handler))
                .route_layer(middleware::from_fn(within_time_limit)),
        );
    let router = router.merge(volumes_router(VolumesState {}));
    let router = router.merge(crate::daemon::handlers::billing::payments::routes(
        &app_state,
    ));
    router.merge(core::api::rest::edge::router(edge_state))
}
#[cfg(test)]
mod tests {
    fn sample() { Router::new().route("/v1/only-in-a-test", get(sample)); }
}
`;

const VOLUMES = `
pub(crate) const SELF_PATH: &str = "/v1/volumes/self";
pub(crate) fn volumes_router(state: VolumesState) -> Router {
    Router::new()
        .route(SELF_PATH, get(describe))
        .route(&format!("{SELF_PATH}/{{sha256}}"), get(download))
        .route(
            "/v1/volumes/{id}/files/{*path}",
            axum::routing::get(read).layer(limit(get_limit(1), 2)).delete(remove),
        )
}
`;
const PAYMENTS = `
pub(crate) fn routes(state: &AppState) -> Router {
    Router::new().route("/v1/admin/payments", get(list))
}
`;
const EDGE = `
pub fn router(state: EdgeApiState) -> Router {
    Router::new().route("/v1/edge/hosts/{id}", get(get_host).patch(patch_host))
}
`;

const sources = () =>
  new Map([
    ['agents', ''],
    ['volumes', VOLUMES],
    ['billing', ''],
    ['payments', PAYMENTS],
    ['edge', EDGE],
  ]);

test('a route is read with each of its methods, from a literal, a constant or a format', () => {
  assert.deepEqual(routesOf(VOLUMES), [
    'GET /v1/volumes/self',
    'GET /v1/volumes/self/{sha256}',
    'GET /v1/volumes/{id}/files/{*path}',
    'DELETE /v1/volumes/{id}/files/{*path}',
  ]);
});

test('a route in a comment or in a test is none', () => {
  const read = routesOf(ROUTER);
  assert.ok(read.includes('POST /v1/agents'));
  assert.ok(!read.some((route) => /removed|only-in-a-test/.test(route)));
});

test('a `route` call of another type, which takes other arguments, declares none', () => {
  assert.deepEqual(routesOf('match router.route(&tenant, &person, request).await {}'), []);
});

test('a route whose path or method cannot be read stops the check', () => {
  assert.throws(() => routesOf('Router::new().route(&path_of(state), get(read))'), /path/);
  assert.throws(() => routesOf('Router::new().route("/v1/a", handler)'), /method/);
});

test('the router names the handler modules whose routes it merges', () => {
  assert.deepEqual(handlerModules(ROUTER).sort(), ['agents', 'billing', 'payments', 'volumes']);
});

test('the orchestrator routes what its router and every merged router declare', () => {
  assert.deepEqual(coreRoutes(ROUTER, sources()).sort(), [
    'DELETE /v1/volumes/{id}/files/{*path}',
    'GET /v1/admin/payments',
    'GET /v1/agents',
    'GET /v1/agents/{id}',
    'GET /v1/billing/prices',
    'GET /v1/edge/hosts/{id}',
    'GET /v1/volumes/self',
    'GET /v1/volumes/self/{sha256}',
    'GET /v1/volumes/{id}/files/{*path}',
    'PATCH /v1/edge/hosts/{id}',
    'POST /v1/agents',
  ]);
});

test('a merged router that no source declares stops the check', () => {
  const without = sources();
  without.set('volumes', '');
  assert.throws(() => coreRoutes(ROUTER, without), /volumes_router/);
  const unread = sources();
  unread.delete('payments');
  assert.throws(() => coreRoutes(ROUTER, unread), /payments/);
});

const PAGE = [
  '| Route group | Mechanism |',
  '| ----------- | --------- |',
  '| `GET /v1/named-only` | None |',
  '',
  '### `GET /v1/agents/{agent_id}`',
  '',
  'As `GET /v1/mentioned` does.',
  '',
  '```bash',
  'curl `GET /v1/in-an-example`',
  '```',
  '',
  '| Method | Path |',
  '| ------ | ---- |',
  '| `POST`   | `/v1/agents?force=` |',
  '',
  '| Route | Answer |',
  '| ----- | ------ |',
  '| `DELETE /v1/volumes/:id/files/{path}?all=` | What `GET /v1/mentioned` has. |',
  '',
  '`GET /v1/a`, `GET /v1/b` and `GET /v1/c` read them; `GET /v1/mentioned` does not.',
].join('\n');

test("a page describes the routes of its headings, its tables' first cells and a paragraph's opening", () => {
  const { described, named } = pageRoutes(PAGE);
  assert.deepEqual(described, [
    'GET /v1/agents/{agent_id}',
    'POST /v1/agents',
    'DELETE /v1/volumes/:id/files/{path}',
    'GET /v1/a',
    'GET /v1/b',
    'GET /v1/c',
  ]);
  assert.ok(named.some(({ route, line }) => route === 'GET /v1/mentioned' && line === 7));
  assert.ok(named.some(({ route }) => route === 'GET /v1/named-only'));
  assert.ok(!named.some(({ route }) => route === 'GET /v1/in-an-example'));
});

test('a route is the same whatever its parameters are called', () => {
  const page = { file: 'a.mdx', text: '### `GET /v1/agents/:agent`\n' };
  assert.deepEqual(differences(['GET /v1/agents/{id}'], [page], []), { wrong: [], unrouted: [] });
});

test('a route no page describes, and one the orchestrator does not have, are each told', () => {
  const page = { file: 'a.mdx', text: '### `GET /v1/gone`\n\nSee `POST /v1/new`.\n' };
  assert.deepEqual(differences(['POST /v1/new'], [page], []), {
    wrong: ['POST /v1/new is routed, and no API page describes it'],
    unrouted: ['a.mdx:1: GET /v1/gone'],
  });
});

test('an internal route is named on a page and not described', () => {
  const internal = ['POST /v1/internal/x'];
  const named = { file: 'a.mdx', text: 'Internal: `POST /v1/internal/x`.\n' };
  assert.deepEqual(differences(internal, [named], internal), { wrong: [], unrouted: [] });
  const silent = { file: 'a.mdx', text: 'Nothing.\n' };
  assert.deepEqual(differences(internal, [silent], internal), {
    wrong: ['POST /v1/internal/x is internal, and no API page names it as internal'],
    unrouted: [],
  });
  const described = { file: 'a.mdx', text: '### `POST /v1/internal/x`\n' };
  assert.deepEqual(differences(internal, [described], internal), {
    wrong: ['POST /v1/internal/x is internal, and an API page describes it'],
    unrouted: [],
  });
  assert.deepEqual(differences([], [named], internal), {
    wrong: [],
    unrouted: ['POST /v1/internal/x, listed as internal,'],
  });
});

// The pages are written with the change that adds a route, and the
// orchestrator's main branch gets that change with its push: until then the
// route is named and not routed.
test("a route the orchestrator's main does not have yet is told, and fails unless its push may follow", () => {
  const found = { wrong: [], unrouted: ['a.mdx:1: GET /v1/new'] };
  assert.deepEqual(report(found, false), { lines: ['a.mdx:1: GET /v1/new is not routed'], failed: true });
  assert.deepEqual(report(found, true), {
    lines: ["a.mdx:1: GET /v1/new waits for core's push"],
    failed: false,
  });
});

test('a route no page describes fails whether or not a push may follow', () => {
  const found = { wrong: ['POST /v1/new is routed, and no API page describes it'], unrouted: [] };
  for (const mayFollow of [false, true]) {
    assert.deepEqual(report(found, mayFollow), { lines: found.wrong, failed: true });
  }
  assert.deepEqual(report({ wrong: [], unrouted: [] }, false), { lines: [], failed: false });
});

test('the check itself: a push that may follow passes, and an unread source or an unknown argument never does', () => {
  const checkout = mkdtempSync(path.join(tmpdir(), 'rest-routes-'));
  const put = (file, text) => {
    mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true });
    writeFileSync(path.join(checkout, file), text);
  };
  const check = (...args) => {
    const run = spawnSync(process.execPath, [path.join(root, 'scripts/rest-routes-check.mjs'), ...args], {
      encoding: 'utf8',
      env: { ...process.env, AEGIS_ORCHESTRATOR_DIR: checkout },
    });
    return { status: run.status, text: run.stdout };
  };
  try {
    put('cli/src/daemon/router.rs', 'fn create_router() { Router::new().route("/v1/agents", get(list)) }\n');
    const unread = check(MAY_FOLLOW);
    assert.equal(unread.status, 1);
    assert.match(unread.text, /edge\.rs/);

    put('orchestrator/core/src/api/rest/edge.rs', 'pub fn router() -> Router { Router::new() }\n');
    const strict = check();
    assert.equal(strict.status, 1);
    assert.match(strict.text, /is not routed/);
    const waiting = check(MAY_FOLLOW);
    assert.equal(waiting.status, 0, waiting.text);
    assert.match(waiting.text, /waits for core's push/);
    assert.equal(check('--may-folow').status, 1);

    put('cli/src/daemon/router.rs', 'fn create_router() { Router::new().route("/v1/not-on-a-page", get(list)) }\n');
    const undescribed = check(MAY_FOLLOW);
    assert.equal(undescribed.status, 1);
    assert.match(undescribed.text, /GET \/v1\/not-on-a-page is routed, and no API page describes it/);
  } finally {
    rmSync(checkout, { recursive: true, force: true });
  }
});

test('the pages are there, describe routes and name every internal one', () => {
  const pages = PAGES.map((file) => pageRoutes(readFileSync(path.join(root, file), 'utf8')));
  for (const [i, page] of pages.entries()) assert.ok(page.described.length > 0, PAGES[i]);
  const named = pages.flatMap((page) => page.named.map(({ route }) => route));
  for (const route of INTERNAL) assert.ok(named.includes(route), route);
});
