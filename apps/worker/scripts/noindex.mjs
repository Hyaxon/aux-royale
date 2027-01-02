// Development deploys only: tells search engines to leave the site alone. Runs after the web build,
// which empties dist, so a production build never picks this up.
import { existsSync, writeFileSync } from 'node:fs';

const dist = new URL('../../web/dist/', import.meta.url);
if (!existsSync(new URL('index.html', dist))) throw new Error('Build the web app first.');
const headers = new URL('_headers', dist);
if (existsSync(headers)) throw new Error('dist/_headers already exists. Run a fresh build first.');
writeFileSync(headers, '/*\n  X-Robots-Tag: noindex\n');
