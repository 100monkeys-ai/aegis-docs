import { gonePaths } from './gone-paths.mjs';

const gone = new Set(gonePaths);

export const isGone = (pathname) => {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    path = pathname;
  }
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return gone.has(path);
};

// Host paths, API routes, and placeholders that appear inside documentation
// samples. They were never pages. 410 tells a crawler to drop the URL.
// Former documentation URLs are 301s in public/_redirects, not here.
export async function onRequest(context) {
  if (isGone(new URL(context.request.url).pathname)) {
    return new Response('This path is not a documentation page.\n', {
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
