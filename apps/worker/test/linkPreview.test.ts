import { env, runInDurableObject, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import html from '../../web/index.html?raw';
import { handlePage } from '../src/linkPreview';
import type { Lobby } from '../src/lobby';

const BASE = 'https://example.com';

/** Tests run without a web build, so stand in for the static files with the real index.html. */
let lastAssetRequest: Request | undefined;
const pageEnv = {
  ...env,
  LOBBY: env.LOBBY,
  ASSETS: {
    fetch: (request: Request) => {
      lastAssetRequest = request;
      return Promise.resolve(
        new Response(html, {
          headers: { 'content-type': 'text/html; charset=utf-8', etag: '"x"', 'x-robots-tag': 'y' },
        }),
      );
    },
  },
} as unknown as Env;

const load = (path: string, init?: RequestInit) =>
  handlePage(new Request(`${BASE}${path}`, init), pageEnv);

async function card(path: string): Promise<Record<string, string>> {
  const text = await (await load(path)).text();
  const tags = text.matchAll(/<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"/g);
  return Object.fromEntries([...tags].map((m) => [m[1]!, m[2]!]));
}

async function createLobby(): Promise<string> {
  const res = await SELF.fetch(`${BASE}/api/lobby`, { method: 'POST' });
  return ((await res.json()) as { code: string }).code;
}
const stub = (code: string) =>
  env.LOBBY.get(env.LOBBY.idFromName(code)) as unknown as DurableObjectStub<Lobby>;

describe('link previews', () => {
  it('shows the general card for the home page, with full addresses', async () => {
    expect(await card('/')).toMatchObject({
      'og:title': 'Aux Royale',
      'og:url': `${BASE}/`,
      'og:image': `${BASE}/link-preview.png`,
      'twitter:card': 'summary_large_image',
    });
  });

  it('names the lobby on an invite, however the code is typed', async () => {
    const code = await createLobby();
    for (const path of [`/${code}`, `/${code.toLowerCase()}`, `/${code}/`]) {
      expect(await card(path)).toMatchObject({
        'og:title': `Join my Aux Royale lobby: ${code}`,
        'og:url': `${BASE}/${code}`,
        'og:image': `${BASE}/link-preview-invite.png`,
      });
    }
  });

  it('changes nothing in the lobby', async () => {
    const code = await createLobby();
    const stored = () =>
      runInDurableObject(stub(code), async (_, ctx) => [...(await ctx.storage.list())]);
    const before = await stored();
    await card(`/${code}`);
    expect(await stored()).toEqual(before);
  });

  it('falls back to the general card without creating a lobby', async () => {
    const general = await card('/');
    expect(await card('/ZZZZZ')).toEqual(general);
    await runInDurableObject(stub('ZZZZZ'), async (_, ctx) => {
      expect((await ctx.storage.list()).size).toBe(0);
    });
    expect(await card('/not-a-code')).toEqual(general);
  });

  it('falls back to the general card once a lobby has ended', async () => {
    const code = await createLobby();
    await runInDurableObject(stub(code), (lobby) =>
      (lobby as unknown as { destroy(): Promise<void> }).destroy(),
    );
    expect(await card(`/${code}`)).toEqual(await card('/'));
  });

  it('keeps the TV page on the general card', async () => {
    const code = await createLobby();
    expect(await card(`/${code}/tv`)).toEqual(await card('/'));
  });

  it('never answers from an old copy, and keeps the other headers', async () => {
    const res = await load('/', { headers: { 'if-none-match': '"x"' } });
    expect(lastAssetRequest?.headers.has('if-none-match')).toBe(false);
    expect(res.headers.has('etag')).toBe(false);
    expect(res.headers.get('x-robots-tag')).toBe('y');
  });
});
