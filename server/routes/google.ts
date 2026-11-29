import { Router } from 'express';
import { requirePermission } from '../auth/middleware.js';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import type { GoogleOAuth } from '../google/oauth.js';

/** Cookie com o nonce do state; o callback (/auth/google/callback) confere e apaga. */
export const OAUTH_NONCE_COOKIE = 'g_oauth_nonce';

/** Valor de um cookie do header (sem cookie-parser: só este cookie é lido). */
export function readCookie(header: string | undefined, name: string): string {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) {
      try { return decodeURIComponent(v.join('=')); } catch { return ''; }
    }
  }
  return '';
}

const notConnected = () => new ApiError(404, 'GOOGLE_NOT_CONNECTED', 'Conecte sua conta Google para continuar.');

/** Conta Google do usuário logado (backup no Drive). Tokens ficam no servidor. */
export function createGoogleRouter(g: GoogleOAuth) {
  const r = Router();
  const guard = requirePermission();

  r.get('/google/status', guard, asyncHandler(async (req, res) => {
    res.json({ configured: g.configured, ...(await g.status(req.user!.id)) });
  }));

  r.get('/google/auth-url', guard, (req, res) => {
    const { url, nonce } = g.authUrl(req.user!.id);
    // Lax: o retorno do Google é navegação GET de primeiro nível, então o cookie vai junto.
    res.cookie(OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/auth/google', maxAge: 10 * 60 * 1000,
    });
    res.set('Cache-Control', 'no-store').json({ url });
  });

  // Só o access_token (vale ~1h): o navegador fala direto com a API do Drive.
  r.get('/google/access-token', guard, asyncHandler(async (req, res) => {
    const t = await g.accessToken(req.user!.id);
    if (!t) throw notConnected();
    res.set('Cache-Control', 'no-store').json(t);
  }));

  r.delete('/google/connection', guard, asyncHandler(async (req, res) => {
    await g.disconnect(req.user!.id);
    res.status(204).end();
  }));

  return r;
}
