import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {handleCoachRequest} from './worker/coach';

const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));
const commitSha = (process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA || 'local').slice(0, 7);
const branch = process.env.WORKERS_CI_BRANCH || process.env.CF_PAGES_BRANCH || 'local';

export default defineConfig(() => {
  return {
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
      __COMMIT_SHA__: JSON.stringify(commitSha),
      __BRANCH__: JSON.stringify(branch),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Yalnız geliştirme sunucusu (AI Studio önizlemesi): /api/coach isteğini
      // canlıdakiyle AYNI koda verir. Canlıda bu işi worker/index.ts yapar.
      {
        name: 'coach-dev-api',
        apply: 'serve',
        configureServer(server) {
          server.middlewares.use('/api/coach', async (req, res) => {
            const chunks: Buffer[] = [];
            for await (const chunk of req) {
              chunks.push(Buffer.from(chunk));
            }
            const env = {...loadEnv('development', __dirname, 'GEMINI_'), ...process.env};
            const response = await handleCoachRequest(
              new Request('http://localhost/api/coach', {
                method: req.method,
                body: req.method === 'POST' ? Buffer.concat(chunks).toString('utf-8') : undefined,
              }),
              {GEMINI_API_KEY: env.GEMINI_API_KEY, GEMINI_MODEL: env.GEMINI_MODEL},
              true
            );
            res.statusCode = response.status;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(await response.text());
          });
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
