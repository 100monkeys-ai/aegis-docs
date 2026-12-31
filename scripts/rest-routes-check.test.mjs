// scripts/rest-routes-check.mjs reads the orchestrator's routes from its
// source and the API pages' routes from their text, and says where they
// differ. These tests give it small samples of both.
//
// Usage: node --test scripts/rest-routes-check.test.mjs   (npm run scripts:test)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INTERNAL,
  PAGES,
  coreRoutes,
  differences,
  handlerModules,
  pageRoutes,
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
  assert.deepEqual(differences(['GET /v1/agents/{id}'], [page], []), []);
});

test('a route no page describes, and one the orchestrator does not have, are each told', () => {
  const page = { file: 'a.mdx', text: '### `GET /v1/gone`\n\nSee `POST /v1/new`.\n' };
  assert.deepEqual(differences(['POST /v1/new'], [page], []), [
    'POST /v1/new is routed, and no API page describes it',
    'a.mdx:1: GET /v1/gone is not routed',
  ]);
});

test('an internal route is named on a page and not described', () => {
  const internal = ['POST /v1/internal/x'];
  const named = { file: 'a.mdx', text: 'Internal: `POST /v1/internal/x`.\n' };
  assert.deepEqual(differences(internal, [named], internal), []);
  const silent = { file: 'a.mdx', text: 'Nothing.\n' };
  assert.deepEqual(differences(internal, [silent], internal), [
    'POST /v1/internal/x is internal, and no API page names it as internal',
  ]);
  const described = { file: 'a.mdx', text: '### `POST /v1/internal/x`\n' };
  assert.deepEqual(differences(internal, [described], internal), [
    'POST /v1/internal/x is internal, and an API page describes it',
  ]);
  assert.deepEqual(differences([], [silent], internal), [
    'POST /v1/internal/x is listed as internal, and it is not routed',
  ]);
});

test('the pages are there, describe routes and name every internal one', () => {
  const pages = PAGES.map((file) => pageRoutes(readFileSync(path.join(root, file), 'utf8')));
  for (const [i, page] of pages.entries()) assert.ok(page.described.length > 0, PAGES[i]);
  const named = pages.flatMap((page) => page.named.map(({ route }) => route));
  for (const route of INTERNAL) assert.ok(named.includes(route), route);
});
