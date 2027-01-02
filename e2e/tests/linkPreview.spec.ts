import { expect, test } from '@playwright/test';

/** What a preview bot sees: the plain HTML, with no JavaScript run. Invites are in lobby.spec. */
test('the site comes with a preview card', async ({ request }) => {
  const home = await (await request.get('/')).text();
  expect(home).toContain('property="og:title" content="Aux Royale"');
  // Full address: wrangler dev answers as the configured domain, not localhost.
  expect(home).toMatch(/property="og:image" content="https?:\/\/[^/"]+\/link-preview.png"/);
  expect(await (await request.get('/ZZZZZ')).text()).toBe(home);

  for (const name of ['link-preview', 'link-preview-invite']) {
    const image = await request.get(`/${name}.png`);
    expect(image.headers()['content-type']).toBe('image/png');
  }
});
