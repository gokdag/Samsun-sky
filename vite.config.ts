import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { defineConfig, type Connect, type Plugin } from 'vite';

const TYPES: Record<string, string> = { '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.m4a': 'audio/mp4' };

/** World tiles come straight from disk: no file index to go stale after a rebuild, and real 404s. */
function worldData(): Plugin {
  const root = join(import.meta.dirname, 'public', 'data');
  const serve: Connect.NextHandleFunction = (req, res) => {
    const rel = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]));
    const file = join(root, rel);
    try {
      if (!file.startsWith(root) || !statSync(file).isFile()) throw new Error('missing');
      res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
      res.setHeader('Content-Length', statSync(file).size);
      res.setHeader('Cache-Control', 'no-cache');
      createReadStream(file).pipe(res);
    } catch {
      res.statusCode = 404;
      res.end('not found');
    }
  };
  return { name: 'world-data', configureServer: (s) => void s.middlewares.use('/data', serve) };
}

export default defineConfig({
  base: './',
  plugins: [worldData()],
  server: { port: 5188, strictPort: true, watch: { ignored: ['**/data-cache/**', '**/public/data/**', '**/.venv/**', '**/artifacts/**'] } },
  preview: { port: 5189, strictPort: true },
  build: { target: 'es2023', chunkSizeWarningLimit: 1500, sourcemap: true },
  worker: { format: 'es' },
});
