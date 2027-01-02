import { normalizeLobbyCode } from '@aux-royale/shared';

/** `/CODE`, an invite. Anything deeper (like `/CODE/tv`) gets the general card. */
const INVITE_PATH = /^\/([^/]+)\/?$/;

/**
 * Serve a page with its link preview filled in, for apps like Discord that read the tags without
 * running any JavaScript. The general card's text lives in `apps/web/index.html`.
 */
export async function handlePage(request: Request, env: Env): Promise<Response> {
  const { origin, pathname } = new URL(request.url);
  // Every path shares one index.html, so its ETag says nothing about the tags we add: always
  // fetch the whole page, and don't pass the ETag on.
  const headers = new Headers(request.headers);
  headers.delete('if-none-match');
  headers.delete('if-modified-since');
  const page = await env.ASSETS.fetch(new Request(request, { headers }));
  if (!page.headers.get('content-type')?.startsWith('text/html')) return page;
  return fillLinkPreview(page, origin, await inviteCode(pathname, env));
}

/** The code in an invite link, if that lobby is open right now. */
async function inviteCode(pathname: string, env: Env): Promise<string | null> {
  const code = normalizeLobbyCode(INVITE_PATH.exec(pathname)?.[1] ?? '');
  if (!code) return null;
  try {
    return (await env.LOBBY.get(env.LOBBY.idFromName(code)).isOpen()) ? code : null;
  } catch (e) {
    // The page matters more than its card.
    console.error('Link preview lookup failed', e);
    return null;
  }
}

/** Point the preview's addresses at the site being shared, and name the lobby on an invite. */
function fillLinkPreview(page: Response, origin: string, code: string | null): Response {
  const set = (content: string) => ({
    element: (tag: Element) => void tag.setAttribute('content', content),
  });
  const rewriter = new HTMLRewriter()
    .on('meta[property="og:url"]', set(`${origin}/${code ?? ''}`))
    .on(
      'meta[property="og:image"]',
      set(`${origin}/${code ? 'link-preview-invite' : 'link-preview'}.png`),
    );
  if (code) {
    // Apps keep previews for a long time, so only say what stays true: no host, game or players.
    rewriter
      .on('meta[property="og:title"]', set(`Join my Aux Royale lobby: ${code}`))
      .on('meta[property="og:description"]', set('Open the link, pick a name and you’re in.'))
      .on('meta[property="og:image:alt"]', set('You’re invited. Join the lobby.'));
  }
  const filled = rewriter.transform(page);
  const headers = new Headers(filled.headers);
  headers.delete('etag');
  return new Response(filled.body, { status: filled.status, headers });
}
