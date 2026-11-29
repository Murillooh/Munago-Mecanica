import crypto from 'node:crypto';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHarness } from '../test/apiHarness.js';
import { googleConnections } from '../db/schema.js';
import { createGoogleOAuth, decryptJson, encryptJson, signState, verifyState, type GoogleOAuth } from './oauth.js';
import { createGoogleRouter, readCookie } from '../routes/google.js';

type H = Awaited<ReturnType<typeof createHarness>>;

function fakeClient() {
  return {
    generateAuthUrl: vi.fn((o: { state: string; scope: string[] }) => `https://accounts.google.com/o?state=${o.state}&scope=${o.scope.join(' ')}`),
    getToken: vi.fn(async (code: string) => ({
      tokens: { access_token: `at-${code}`, refresh_token: `rt-${code}`, expiry_date: Date.now() + 3600_000, scope: 'drive.file' },
    })),
    setCredentials: vi.fn(),
    refreshAccessToken: vi.fn(async () => ({ credentials: { access_token: 'at-refreshed', expiry_date: Date.now() + 3600_000 } })),
    revokeToken: vi.fn(async () => ({})),
  };
}

const stateFrom = (url: string) => new URL(url).searchParams.get('state')!;
/** Nonce que a rota gravou no cookie (Set-Cookie). */
const nonceFrom = (res: { headers: Record<string, unknown> }) =>
  String((res.headers['set-cookie'] as string[]).find((c) => c.startsWith('g_oauth_nonce='))).split(';')[0].split('=')[1];

describe('state e criptografia', () => {
  const key = crypto.randomBytes(32);

  it('state assinado devolve o usuário; adulterado ou expirado não', () => {
    const s = signState(key, 'user-1', 1_000);
    expect(verifyState(key, s, 2_000)).toBe('user-1');
    expect(verifyState(key, s, 1_000 + 11 * 60_000)).toBeNull();
    expect(verifyState(crypto.randomBytes(32), s, 2_000)).toBeNull();

    const [body, mac] = s.split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'admin', exp: 9e15, n: 'x' })).toString('base64url');
    expect(verifyState(key, `${forged}.${mac}`, 2_000)).toBeNull();
    expect(verifyState(key, body, 2_000)).toBeNull();

    const withNonce = signState(key, 'user-1', 1_000, 'n1');
    expect(verifyState(key, withNonce, 2_000, 'n1')).toBe('user-1');
    expect(verifyState(key, withNonce, 2_000, 'n2')).toBeNull();
  });

  it('readCookie acha só o cookie pedido', () => {
    expect(readCookie('a=1; g_oauth_nonce=abc%3D; b=2', 'g_oauth_nonce')).toBe('abc=');
    expect(readCookie('xg_oauth_nonce=nao', 'g_oauth_nonce')).toBe('');
    expect(readCookie(undefined, 'g_oauth_nonce')).toBe('');
    expect(readCookie('g_oauth_nonce=%E0', 'g_oauth_nonce')).toBe('');
  });

  it('AES-GCM: ida e volta; dado alterado falha', () => {
    const enc = encryptJson(key, { refresh_token: 'segredo' });
    expect(enc).not.toContain('segredo');
    expect(decryptJson(key, enc)).toEqual({ refresh_token: 'segredo' });
    const [iv, tag, data] = enc.split('.');
    expect(() => decryptJson(key, [iv, tag, data.slice(0, -2) + 'AA'].join('.'))).toThrow();
  });
});

/** Fluxo completo no mesmo navegador: state + nonce do cookie. */
async function connect(g: GoogleOAuth, code: string, user = 'editor') {
  const { url, nonce } = g.authUrl(user);
  await g.handleCallback(code, stateFrom(url), nonce);
}

describe('Google OAuth', () => {
  let h: H;
  let g: GoogleOAuth;
  let client: ReturnType<typeof fakeClient>;

  beforeEach(async () => {
    client = fakeClient();
    h = await createHarness((db) => {
      g = createGoogleOAuth({ db, clientId: 'cid', clientSecret: 'secret', redirectUri: 'http://x/cb', makeClient: () => client as never });
      return (r) => r.use(createGoogleRouter(g));
    });
  });

  it('exige login aprovado', async () => {
    await h.anon.get('/api/v1/google/access-token').expect(401);
    await h.as('pending').get('/google/auth-url').expect(403);
  });

  it('callback guarda tokens cifrados para o usuário do state; navegador só recebe o access_token', async () => {
    const authRes = await h.as('editor').get('/google/auth-url').expect(200);
    const { url } = authRes.body;
    expect(url).toContain('drive.file');
    expect(url).not.toContain('spreadsheets');
    const cookie = (authRes.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('g_oauth_nonce='))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Path=\/auth\/google/);

    await g.handleCallback('abc', stateFrom(url), nonceFrom(authRes));
    const [row] = await h.db.select().from(googleConnections);
    expect(row.userId).toBe('editor');
    expect(row.tokens).not.toContain('rt-abc');

    const res = await h.as('editor').get('/google/access-token').expect(200);
    expect(res.body).toEqual({ accessToken: 'at-abc', expiresAt: expect.any(Number) });
    expect(JSON.stringify(res.body)).not.toContain('rt-');

    // Outro usuário não enxerga a conexão do editor.
    await h.as('viewer').get('/google/access-token').expect(404);
  });

  it('status mostra a conta Google conectada (e-mail do id_token)', async () => {
    const payload = Buffer.from(JSON.stringify({ email: 'oficina@exemplo.com', email_verified: true })).toString('base64url');
    client.getToken.mockResolvedValueOnce({ tokens: { access_token: 'at', refresh_token: 'rt', expiry_date: Date.now() + 3600_000, scope: 'drive.file', id_token: `h.${payload}.sig` } } as never);
    expect((await h.as('editor').get('/google/status').expect(200)).body).toMatchObject({ connected: false, email: null });

    const authRes = await h.as('editor').get('/google/auth-url').expect(200);
    await g.handleCallback('abc', stateFrom(authRes.body.url), nonceFrom(authRes));
    expect((await h.as('editor').get('/google/status').expect(200)).body).toMatchObject({ connected: true, email: 'oficina@exemplo.com' });
  });

  it('callback com state inválido não grava nada', async () => {
    await expect(g.handleCallback('abc', 'lixo.lixo', 'x')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(client.getToken).not.toHaveBeenCalled();
    expect(await h.db.select().from(googleConnections)).toHaveLength(0);
  });

  it('state de outro navegador (sem o cookie, ou com outro nonce) não grava nada', async () => {
    // Atacante gera o próprio link e manda para a vítima: o navegador dela não tem o cookie dele.
    const { url } = g.authUrl('editor');
    await expect(g.handleCallback('abc', stateFrom(url), '')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await expect(g.handleCallback('abc', stateFrom(url), g.authUrl('editor').nonce)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    expect(client.getToken).not.toHaveBeenCalled();
    expect(await h.db.select().from(googleConnections)).toHaveLength(0);
  });

  it('renova o access_token vencido mantendo o refresh_token', async () => {
    client.getToken.mockResolvedValueOnce({ tokens: { access_token: 'velho', refresh_token: 'rt', expiry_date: Date.now() - 1000, scope: 'x' } });
    await connect(g, 'c');

    expect(await g.accessToken('editor')).toMatchObject({ accessToken: 'at-refreshed' });
    expect(client.refreshAccessToken).toHaveBeenCalledOnce();
    // Segunda chamada usa o token salvo, sem renovar de novo.
    expect(await g.accessToken('editor')).toMatchObject({ accessToken: 'at-refreshed' });
    expect(client.refreshAccessToken).toHaveBeenCalledOnce();
  });

  it('acesso revogado no Google: remove a conexão', async () => {
    client.getToken.mockResolvedValueOnce({ tokens: { access_token: 'velho', refresh_token: 'rt', expiry_date: 0, scope: 'x' } });
    await connect(g, 'c');
    client.refreshAccessToken.mockRejectedValueOnce(new Error('invalid_grant'));

    expect(await g.accessToken('editor')).toBeNull();
    expect(await h.db.select().from(googleConnections)).toHaveLength(0);
  });

  it('desconectar apaga e revoga', async () => {
    await connect(g, 'abc');
    await h.as('editor').del('/google/connection').expect(204);
    expect(client.revokeToken).toHaveBeenCalledWith('rt-abc');
    expect((await h.as('editor').get('/google/status').expect(200)).body).toMatchObject({ connected: false });
  });

});
