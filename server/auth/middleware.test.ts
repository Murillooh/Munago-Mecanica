import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createTestDb } from '../test/testDb.js';
import { authMiddleware, requirePermission, requireAdmin, effectivePermissions, ROLE_PERMISSIONS } from './middleware.js';
import { UNASSIGNED_WORKSPACE, users, workspaces } from '../db/schema.js';
import type { DB } from '../db/client.js';

// Token fake: "sub|email|verified|picture"
const fakeVerifier = {
  verify: async (token: string) => {
    if (token === 'bad') throw new Error('invalid');
    const [sub, email, verified = 'true', picture] = token.split('|');
    return { sub, email, email_verified: verified === 'true', name: 'Fulano', picture };
  },
};

function buildApp(db: DB) {
  const app = express();
  app.use(authMiddleware({ db, verifier: fakeVerifier, bootstrapAdmins: ['boss@x.com'] }));
  app.get('/me', (req, res) => res.json({ ...req.user, activeWorkspace: req.workspaceId }));
  app.get('/inv', requirePermission('canManageInventory'), (_req, res) => res.json({ ok: true }));
  app.get('/read', requirePermission(), (_req, res) => res.json({ ok: true }));
  app.get('/admin', requireAdmin, (_req, res) => res.json({ ok: true }));
  return app;
}

const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

describe('authMiddleware', () => {
  let db: DB;
  beforeEach(async () => { db = await createTestDb(); });

  it('401 sem token', async () => {
    const res = await request(buildApp(db)).get('/me').expect(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  it('401 com token inválido', async () => {
    const res = await request(buildApp(db)).get('/me').set(auth('bad')).expect(401);
    expect(res.body.code).toBe('INVALID_TOKEN');
  });

  it('primeiro acesso fica aguardando, sem oficina, até um admin colocar numa', async () => {
    const before = await db.select().from(workspaces);
    const res = await request(buildApp(db)).get('/me').set(auth('s1|a@x.com')).expect(200);
    // viewer (e não admin): admin pendente passaria pelo requireLogin.
    expect(res.body).toMatchObject({ id: 's1', email: 'a@x.com', role: 'viewer', status: 'pending', isSuperAdmin: false, workspaceId: UNASSIGNED_WORKSPACE });
    expect(await db.select().from(workspaces)).toHaveLength(before.length);
    await request(buildApp(db)).get('/read').set(auth('s1|a@x.com')).expect(403);
  });

  it('admin geral no primeiro acesso é só o usuário: aprovado, sem Base própria', async () => {
    const before = (await db.select().from(workspaces)).length;
    const res = await request(buildApp(db)).get('/me').set(auth('s2|boss@x.com')).expect(200);
    expect(res.body).toMatchObject({ role: 'admin', status: 'approved', isSuperAdmin: true, workspaceId: UNASSIGNED_WORKSPACE });
    expect(await db.select().from(workspaces)).toHaveLength(before);
  });

  it('admin geral que tinha Base própria sai dela (a Base continua)', async () => {
    await db.insert(workspaces).values({ id: 'minha', name: 'Base de Fulano' });
    await db.insert(users).values({ id: 's2', workspaceId: 'minha', email: 'boss@x.com', name: 'Fulano', role: 'admin', status: 'approved' });
    const res = await request(buildApp(db)).get('/me').set(auth('s2|boss@x.com')).expect(200);
    expect(res.body.workspaceId).toBe(UNASSIGNED_WORKSPACE);
    expect(await db.select().from(workspaces).where(eq(workspaces.id, 'minha'))).toHaveLength(1);
  });

  it('grava a foto do Google (só https) e atualiza quando muda', async () => {
    const app = buildApp(db);
    const photo = (await request(app).get('/me').set(auth('s1|a@x.com|true|https://lh3.googleusercontent.com/a'))).body.photoUrl;
    expect(photo).toBe('https://lh3.googleusercontent.com/a');
    await request(app).get('/me').set(auth('s1|a@x.com|true|https://lh3.googleusercontent.com/b'));
    await request(app).get('/me').set(auth('s1|a@x.com|true|javascript:alert(1)'));
    // Login por senha (sem picture) mantém a foto.
    await request(app).get('/me').set(auth('s1|a@x.com'));
    expect((await db.select().from(users))[0].photoUrl).toBe('https://lh3.googleusercontent.com/b');
  });

  it('segundo acesso reaproveita o mesmo usuário', async () => {
    const app = buildApp(db);
    await request(app).get('/me').set(auth('s1|a@x.com'));
    await request(app).get('/me').set(auth('s1|a@x.com')).expect(200);
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('e-mail de bootstrap vira admin geral (case-insensitive)', async () => {
    const res = await request(buildApp(db)).get('/me').set(auth('s2|BOSS@x.com')).expect(200);
    expect(res.body).toMatchObject({ email: 'boss@x.com', role: 'admin', status: 'approved', isSuperAdmin: true });
  });

  it('admin geral troca de oficina pelo header; os demais não', async () => {
    await db.insert(workspaces).values({ id: 'w2', name: 'Outra' });
    const app = buildApp(db);
    const boss = await request(app).get('/me').set(auth('s2|boss@x.com')).set('X-Workspace-Id', 'w2').expect(200);
    expect(boss.body.activeWorkspace).toBe('w2');
    const other = await request(app).get('/me').set(auth('s1|a@x.com')).set('X-Workspace-Id', 'w2').expect(200);
    expect(other.body.activeWorkspace).toBe(other.body.workspaceId);
    const missing = await request(app).get('/me').set(auth('s2|boss@x.com')).set('X-Workspace-Id', 'nao-existe').expect(404);
    expect(missing.body.code).toBe('WORKSPACE_NOT_FOUND');
  });

  it('e-mail não confirmado não entra (nem como admin geral, nem cai na fila)', async () => {
    const res = await request(buildApp(db)).get('/me').set(auth('s2|boss@x.com|false')).expect(403);
    expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it('substring do e-mail não dá admin geral (regra antiga "murillo")', async () => {
    const res = await request(buildApp(db)).get('/me').set(auth('s9|boss@x.com.evil')).expect(200);
    expect(res.body.isSuperAdmin).toBe(false);
  });

  it('acha usuário existente pelo e-mail verificado sem trocar o id interno', async () => {
    await db.insert(users).values({ id: 'firebase-uid', workspaceId: 'default', email: 'c@x.com', name: 'C', role: 'editor', status: 'approved' });
    const res = await request(buildApp(db)).get('/me').set(auth('s3|C@x.com')).expect(200);
    expect(res.body).toMatchObject({ id: 'firebase-uid', role: 'editor', status: 'approved' });
  });

  it('senha e Google (subs diferentes, mesmo e-mail) caem no mesmo usuário', async () => {
    const app = buildApp(db);
    const first = await request(app).get('/me').set(auth('cognito-sub|boss@x.com')).expect(200);
    const viaGoogle = await request(app).get('/me').set(auth('google-sub|boss@x.com')).expect(200);
    const again = await request(app).get('/me').set(auth('cognito-sub|boss@x.com')).expect(200);
    expect(viaGoogle.body.id).toBe(first.body.id);
    expect(again.body.id).toBe(first.body.id);
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it('não vincula por e-mail não verificado', async () => {
    await db.insert(users).values({ id: 'firebase-uid', workspaceId: 'default', email: 'c@x.com', name: 'C', role: 'admin', status: 'approved' });
    const res = await request(buildApp(db)).get('/me').set(auth('s4|c@x.com|false')).expect(403);
    expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
  });
});

describe('requirePermission / requireAdmin', () => {
  let db: DB;
  let app: express.Express;
  beforeEach(async () => {
    db = await createTestDb();
    app = buildApp(db);
    await db.insert(users).values([
      { id: 'v', workspaceId: 'default', email: 'v@x.com', name: 'V', role: 'viewer', status: 'approved' },
      { id: 'e', workspaceId: 'default', email: 'e@x.com', name: 'E', role: 'editor', status: 'approved' },
      { id: 'p', workspaceId: 'default', email: 'p@x.com', name: 'P', role: 'editor', status: 'pending' },
      { id: 'a', workspaceId: 'default', email: 'a@x.com', name: 'A', role: 'admin', status: 'pending' },
      { id: 'd', workspaceId: 'default', email: 'd@x.com', name: 'D', role: 'admin', status: 'denied' },
      { id: 'c', workspaceId: 'default', email: 'c@x.com', name: 'C', role: 'viewer', status: 'approved',
        permissions: { ...ROLE_PERMISSIONS.viewer, canManageInventory: true } },
    ]);
  });

  it('viewer aprovado lê mas não gerencia estoque', async () => {
    await request(app).get('/read').set(auth('v|v@x.com')).expect(200);
    const res = await request(app).get('/inv').set(auth('v|v@x.com')).expect(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });

  it('editor aprovado gerencia estoque', async () => {
    await request(app).get('/inv').set(auth('e|e@x.com')).expect(200);
  });

  it('pendente é bloqueado mesmo para leitura', async () => {
    const res = await request(app).get('/read').set(auth('p|p@x.com')).expect(403);
    expect(res.body.code).toBe('NOT_APPROVED');
  });

  it('admin passa mesmo pendente', async () => {
    await request(app).get('/inv').set(auth('a|a@x.com')).expect(200);
    await request(app).get('/admin').set(auth('a|a@x.com')).expect(200);
  });

  it('admin negado é barrado em tudo', async () => {
    await request(app).get('/read').set(auth('d|d@x.com')).expect(403);
    await request(app).get('/inv').set(auth('d|d@x.com')).expect(403);
    await request(app).get('/admin').set(auth('d|d@x.com')).expect(403);
  });

  it('permissão customizada sobrepõe preset do cargo', async () => {
    await request(app).get('/inv').set(auth('c|c@x.com')).expect(200);
  });

  it('não-admin bloqueado em rota admin', async () => {
    await request(app).get('/admin').set(auth('e|e@x.com')).expect(403);
  });

  it('effectivePermissions: admin sempre tem tudo', () => {
    expect(effectivePermissions({ role: 'admin', permissions: ROLE_PERMISSIONS.viewer } as any)).toEqual(ROLE_PERMISSIONS.admin);
  });
});
