import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      // Tests never call YouTube, even when a developer's .dev.vars has a real key.
      miniflare: { bindings: { YOUTUBE_API_KEY: '' } },
    }),
  ],
});
