// worker/index.ts — Cloudflare Worker girişi.
// /api/coach → koç sunucusu. Diğer her adres → dist klasöründeki web sayfası.
import { CoachEnv, handleCoachRequest } from './coach';

interface WorkerEnv extends CoachEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/coach') {
      return handleCoachRequest(request, env);
    }
    if (pathname.startsWith('/api/')) {
      return new Response('Not found', { status: 404 });
    }
    return env.ASSETS.fetch(request);
  },
};
