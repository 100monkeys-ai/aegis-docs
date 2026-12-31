// The API reference pages describe every route the orchestrator serves, and
// name no route it does not. The orchestrator's routes are read from its
// source: `cli/src/daemon/router.rs`, the handler modules it names, and
// `orchestrator/core/src/api/rest/edge.rs`, on aegis-orchestrator's main
// branch, or in the checkout AEGIS_ORCHESTRATOR_DIR names.
//
// A page describes a route that stands in a heading, in the first cell of a
// table's row (or its method and its path in the first two), or at the start
// of a paragraph. A route named elsewhere is a reference to it: it must exist,
// and does not count as described. The routes in INTERNAL are called by the
// platform's own services: a page names them as internal and describes none.
//
// Prints each difference and exits 1 on any, and when a source cannot be read
// (a check that read nothing cannot fail).
//
// With --core-push-may-follow, a route the pages name and the orchestrator does
// not have yet is told as waiting for core's push, and does not fail the check.
// The browser check passes it, because the orchestrator is pushed only after
// this repository's checks have passed. No deploy passes it, so no page goes
// live before the routes it names.
//
// Usage: node scripts/rest-routes-check.mjs [--core-push-may-follow]
//        (npm run rest-routes:check [-- --core-push-may-follow])
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_URL = 'https://raw.githubusercontent.com/100monkeys-ai/aegis-orchestrator/main';
const ROUTER = 'cli/src/daemon/router.rs';
const HANDLERS = 'cli/src/daemon/handlers';
const EDGE = 'orchestrator/core/src/api/rest/edge.rs';

export const PAGES = [
  'content/docs/reference/rest-api.mdx',
  'content/docs/reference/edge-rest-api.mdx',
  'content/docs/reference/configuration-api.mdx',
];

/** The argument that lets the orchestrator's push follow this check. */
export const MAY_FOLLOW = '--core-push-may-follow';

/** The routes only the platform's own services call. */
export const INTERNAL = [
  'POST /v1/consumer/ensure-provisioned',
  'POST /v1/internal/schedules/{id}/fire',
];

/** `source` without its tests, which stand at its end, and without its comments. */
function code(source) {
  const tests = source.search(/^#\[cfg\(test\)\]/m);
  return (tests < 0 ? source : source.slice(0, tests)).replace(/^\s*\/\/.*$/gm, '');
}

/** The arguments of the call whose `(` is at `open`. */
function callArguments(text, open) {
  const found = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) if (text[i] === '\\') i += 1;
    } else if ('([{'.includes(ch)) {
      depth += 1;
    } else if (')]}'.includes(ch)) {
      depth -= 1;
      if (depth === 0) return [...found, text.slice(start, i)].map((a) => a.trim()).filter(Boolean);
    } else if (ch === ',' && depth === 1) {
      found.push(text.slice(start, i));
      start = i + 1;
    }
  }
  throw new Error('a call in the orchestrator\'s source is not closed');
}

/** `text` with what stands in parentheses left out: `get(a).post(b)` is `get().post()`. */
function outline(text) {
  let depth = 0;
  let kept = '';
  for (const ch of text) {
    if (ch === ')') depth -= 1;
    if (depth === 0) kept += ch;
    if (ch === '(') depth += 1;
  }
  return kept;
}

/** The routes `source` declares outside its tests, each `METHOD /path`. */
export function routesOf(source) {
  const text = code(source);
  const constants = new Map(
    [...text.matchAll(/const (\w+): &(?:'static )?str =\s*"([^"]*)"/g)].map((m) => [m[1], m[2]]),
  );
  const valueOf = (name) => {
    if (!constants.has(name)) throw new Error(`a route's path is ${name}, which its source does not declare`);
    return constants.get(name);
  };
  const pathOf = (argument) => {
    const literal = /^"([^"]*)"$/.exec(argument);
    if (literal) return literal[1];
    if (/^\w+$/.test(argument)) return valueOf(argument);
    const format = /^&?format!\(\s*"([^"]*)"\s*,?\s*\)$/.exec(argument);
    if (!format) throw new Error(`a route's path cannot be read: ${argument}`);
    return format[1].replace(/\{\{|\}\}|\{(\w+)\}/g, (whole, name) => (name ? valueOf(name) : whole[0]));
  };
  const routes = [];
  for (const call of text.matchAll(/\.route\(/g)) {
    const given = callArguments(text, call.index + call[0].length - 1);
    // axum's `route` takes a path and its methods; another type's takes others.
    if (given.length !== 2) continue;
    const [first, second] = given;
    const at = pathOf(first);
    const methods = [...outline(second).matchAll(/\b(get|post|put|patch|delete)\(\)/g)].map((m) => m[1]);
    if (methods.length === 0) throw new Error(`the route ${at} has no method that can be read`);
    for (const method of methods) routes.push(`${method.toUpperCase()} ${at}`);
  }
  return routes;
}

/** The handler modules `router` names: `handlers::billing::payments::` is billing and payments. */
export function handlerModules(router) {
  const modules = new Set();
  for (const m of code(router).matchAll(/\bhandlers::((?:[a-z_0-9]+::)+)/g)) {
    for (const name of m[1].split('::')) if (name) modules.add(name);
  }
  return [...modules];
}

/**
 * Every route the orchestrator serves: `router`'s own and those of `sources`,
 * the text of each module by its name. Each router it merges must be declared
 * in one of them, so that none is overlooked.
 */
export function coreRoutes(router, sources) {
  const text = code(router);
  const merges = [...text.matchAll(/\.merge\(\s*([\w:]+)\s*\(/g)].map((m) => m[1]);
  if (merges.length !== [...text.matchAll(/\.merge\(/g)].length) {
    throw new Error(`${ROUTER} merges a router in a way this check cannot read`);
  }
  for (const merged of merges) {
    if (merged === 'Router::new') continue;
    const parts = merged.split('::');
    const name = parts.pop();
    const module = parts.pop();
    const within = module ? [sources.get(module) ?? ''] : [...sources.values()];
    if (!within.some((source) => new RegExp(`\\bfn ${name}\\(`).test(code(source)))) {
      throw new Error(`${ROUTER} merges ${merged}, which is in no source that was read`);
    }
  }
  return [router, ...sources.values()].flatMap(routesOf);
}

const ROUTE = '`(GET|POST|PUT|PATCH|DELETE) (\\/[^\\s`?]*)[^`]*`';
const routesIn = (text) => [...text.matchAll(new RegExp(ROUTE, 'g'))].map((m) => `${m[1]} ${m[2]}`);

/** The routes a page describes, and every one it names, with its line. */
export function pageRoutes(page) {
  const described = [];
  const named = [];
  let example = false;
  let mechanisms = false;
  for (const [i, text] of page.split(/\r?\n/).entries()) {
    if (text.trimStart().startsWith('```')) example = !example;
    if (example) continue;
    let here = [];
    let all = routesIn(text);
    if (text.startsWith('|')) {
      // The table of how each group authenticates names routes and describes none.
      if (text.startsWith('| Route group ')) mechanisms = true;
      const [, first = '', second = ''] = text.split('|').map((cell) => cell.trim());
      const method = /^`(GET|POST|PUT|PATCH|DELETE)`$/.exec(first);
      const at = /^`(\/[^\s`?]*)[^`]*`$/.exec(second);
      if (method && at) {
        here = [`${method[1]} ${at[1]}`];
        all = [...here, ...all];
      } else {
        here = routesIn(first);
      }
      if (mechanisms) here = [];
    } else {
      mechanisms = false;
      if (/^#{2,6} /.test(text)) here = all;
      else here = routesIn(new RegExp(`^${ROUTE}(?:(?:, | and |, and )${ROUTE})*`).exec(text)?.[0] ?? '');
    }
    described.push(...here);
    for (const route of all) named.push({ route, line: i + 1 });
  }
  return { described, named };
}

/** `route` with every parameter written alike: `{id}`, `{*path}` and `:id` are one. */
const shape = (route) => route.replace(/\/(?:\{[^}]*\}|:\w+)/g, '/{}');

/**
 * Every difference between the orchestrator's routes and those of `pages`, each
 * `{ file, text }`: `unrouted` names the routes that the orchestrator does not
 * have, and `wrong` says every other difference.
 */
export function differences(core, pages, internal = INTERNAL) {
  const read = pages.map(({ file, text }) => ({ file, ...pageRoutes(text) }));
  const routed = new Set(core.map(shape));
  const inside = new Set(internal.map(shape));
  const described = new Set(read.flatMap((page) => page.described.map(shape)));
  const named = new Set(read.flatMap((page) => page.named.map(({ route }) => shape(route))));
  const wrong = [];
  const unrouted = [];
  for (const route of internal) {
    if (!routed.has(shape(route))) unrouted.push(`${route}, listed as internal,`);
    if (described.has(shape(route))) wrong.push(`${route} is internal, and an API page describes it`);
    else if (!named.has(shape(route))) wrong.push(`${route} is internal, and no API page names it as internal`);
  }
  for (const route of core) {
    if (!inside.has(shape(route)) && !described.has(shape(route))) {
      wrong.push(`${route} is routed, and no API page describes it`);
    }
  }
  for (const page of read) {
    for (const { route, line } of page.named) {
      if (!routed.has(shape(route)) && !inside.has(shape(route))) {
        unrouted.push(`${page.file}:${line}: ${route}`);
      }
    }
  }
  return { wrong, unrouted };
}

/** What the check prints of `differences`, and whether it fails. */
export function report({ wrong, unrouted }, mayFollow) {
  const state = mayFollow ? "waits for core's push" : 'is not routed';
  return {
    lines: [...wrong, ...unrouted.map((route) => `${route} ${state}`)],
    failed: wrong.length > 0 || (unrouted.length > 0 && !mayFollow),
  };
}

/** The orchestrator's `file`: its main branch's, or the checkout's. */
export async function source(file) {
  const checkout = process.env.AEGIS_ORCHESTRATOR_DIR;
  if (checkout) return readFileSync(path.join(checkout, file), 'utf8');
  const answer = await fetch(`${SOURCE_URL}/${file}`);
  if (!answer.ok) throw new Error(`${SOURCE_URL}/${file} answered ${answer.status}`);
  return answer.text();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const given = process.argv.slice(2);
    const unknown = given.filter((argument) => argument !== MAY_FOLLOW);
    if (unknown.length > 0) throw new Error(`unknown argument ${unknown.join(' ')}`);
    const router = await source(ROUTER);
    const files = [...handlerModules(router).map((name) => [name, `${HANDLERS}/${name}.rs`]), ['edge', EDGE]];
    const sources = new Map(await Promise.all(files.map(async ([name, file]) => [name, await source(file)])));
    const core = coreRoutes(router, sources);
    if (core.length === 0) throw new Error("the orchestrator's source declares no route");
    const pages = PAGES.map((file) => ({ file, text: readFileSync(path.join(root, file), 'utf8') }));
    const found = differences(core, pages);
    const { lines, failed } = report(found, given.includes(MAY_FOLLOW));
    for (const line of lines) console.log(line);
    if (failed) process.exit(1);
    console.log(
      found.unrouted.length > 0
        ? `the API pages describe the orchestrator's ${core.length} routes, and name the routes above before core's push`
        : `the API pages match the orchestrator's ${core.length} routes`,
    );
  } catch (e) {
    console.log(`REST routes check: ${e.message}`);
    process.exit(1);
  }
}
