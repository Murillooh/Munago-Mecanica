import { describe, it, expect } from 'vitest';
import { eq } from 'drizzle-orm';
import { createHarness } from '../test/apiHarness.js';
import { users, workspaces } from '../db/schema.js';

describe('1º acesso: oficina externa e Base da empresa', () => {
  it('oficina externa pede com o nome dela e o admin geral cria a Base externa com ela como dona', async () => {
    const h = await createHarness();
    await h.as('newbie').get('/me').expect(200);
    await h.as('newbie').post('/signup-request', { kind: 'external', workshopName: 'Oficina do Zé' }).expect(200);

    const queue = (await h.as('boss').get('/signups').expect(200)).body;
    expect(queue.find((s: { id: string }) => s.id === 'newbie')).toMatchObject({ requestedWorkshopName: 'Oficina do Zé' });
    // Admin de Base não aprova oficina externa.
    await h.as('admin').post('/signups/newbie/assign', { newWorkspaceName: 'X', external: true, role: 'admin' }).expect(403);

    await h.as('boss').post('/signups/newbie/assign', { newWorkspaceName: 'Oficina do Zé', external: true, role: 'admin' }).expect(200);
    const me = (await h.as('newbie').get('/me').expect(200)).body;
    expect(me).toMatchObject({ status: 'approved', role: 'admin', requestedWorkshopName: null });
    expect(me.workspace).toMatchObject({ name: 'Oficina do Zé', external: true });
    // Pedido só vale enquanto aguarda.
    await h.as('newbie').post('/signup-request', { kind: 'external', workshopName: 'Outra' }).expect(409);
  });

  it('quem escolhe uma Base da empresa é aprovado pelo admin daquela Base, não pelo de outra', async () => {
    const h = await createHarness();
    await h.db.update(workspaces).set({ external: true }).where(eq(workspaces.id, 'other'));
    await h.as('newbie2').get('/me').expect(200);

    const options = (await h.as('newbie2').get('/signup-options').expect(200)).body;
    expect(options).toEqual([{ id: 'default', name: expect.any(String), external: false }, { id: 'other', name: 'Outra Oficina', external: true }]);
    await h.as('newbie2').post('/signup-request', { kind: 'internal', workspaceId: 'nao-existe' }).expect(404);
    await h.as('newbie2').post('/signup-request', { kind: 'internal', workspaceId: 'default' }).expect(200);

    expect((await h.as('outsider').get('/base-signups').expect(200)).body).toHaveLength(0);
    await h.as('outsider').post('/base-signups/newbie2/approve', { profile: 'mecanico' }).expect(409);
    expect((await h.as('admin').get('/base-signups').expect(200)).body).toHaveLength(1);
    await h.as('viewer').get('/base-signups').expect(403);

    await h.as('admin').post('/base-signups/newbie2/approve', { profile: 'mecanico' }).expect(200);
    const me = (await h.as('newbie2').get('/me').expect(200)).body;
    expect(me).toMatchObject({ status: 'approved', workspaceId: 'default', profile: 'mecanico' });
    expect((await h.as('admin').get('/base-signups').expect(200)).body).toHaveLength(0);
  });

  it('quem trabalha numa mecânica parceira é aprovado pelo dono dela (ou pelo admin geral)', async () => {
    const h = await createHarness();
    await h.db.update(workspaces).set({ external: true }).where(eq(workspaces.id, 'other'));
    await h.as('newbie').get('/me').expect(200);
    await h.as('newbie').post('/signup-request', { kind: 'internal', workspaceId: 'other' }).expect(200);

    const queued = (await h.as('boss').get('/signups').expect(200)).body.find((s: { id: string }) => s.id === 'newbie');
    expect(queued).toMatchObject({ requestedWorkspaceId: 'other', requestedWorkspaceName: 'Outra Oficina', requestedWorkspaceExternal: true });
    // Admin de outra Base não vê nem aprova; o dono da mecânica sim.
    expect((await h.as('admin').get('/base-signups').expect(200)).body).toHaveLength(0);
    await h.as('admin').post('/base-signups/newbie/approve', { profile: 'mecanico' }).expect(409);
    expect((await h.as('outsider').get('/base-signups').expect(200)).body.map((u: { id: string }) => u.id)).toEqual(['newbie']);
    await h.as('outsider').post('/base-signups/newbie/approve', { profile: 'mecanico' }).expect(200);

    const me = (await h.as('newbie').get('/me').expect(200)).body;
    expect(me).toMatchObject({ status: 'approved', workspaceId: 'other', profile: 'mecanico' });
    expect(me.workspace).toMatchObject({ external: true });
    expect((await h.as('boss').get('/signups').expect(200)).body).toHaveLength(0);

    // O admin geral também aprova direto na mecânica pedida.
    await h.as('newbie2').get('/me').expect(200);
    await h.as('newbie2').post('/signup-request', { kind: 'internal', workspaceId: 'other' }).expect(200);
    await h.as('boss').post('/signups/newbie2/assign', { workspaceId: 'other', role: 'editor' }).expect(200);
    expect((await h.as('newbie2').get('/me').expect(200)).body).toMatchObject({ status: 'approved', workspaceId: 'other' });
  });

  it('admin geral cria mecânica com o dono; o dono entra como admin e o geral pode trocar o admin depois', async () => {
    const h = await createHarness();
    await h.as('admin').post('/admin/workspaces', { name: 'Moto X' }).expect(403);
    await h.as('boss').post('/admin/workspaces', { name: 'Moto X', owner: { email: 'editor@x.com', name: 'E' } }).expect(409);
    expect((await h.db.select().from(workspaces)).map(w => w.name)).not.toContain('Moto X'); // não sobra mecânica órfã

    const created = (await h.as('boss').post('/admin/workspaces', { name: 'Moto X', owner: { email: 'Dono@Moto.com', name: 'Dono' } }).expect(201)).body;
    expect(created).toMatchObject({ name: 'Moto X', external: true, owner: { email: 'dono@moto.com', role: 'admin', profile: 'admin', status: 'approved' } });
    const me = (await h.anon.get('/api/v1/me').set('Authorization', 'Bearer fb-dono|dono@moto.com').expect(200)).body;
    expect(me).toMatchObject({ id: created.owner.id, role: 'admin', workspace: { id: created.id, name: 'Moto X', external: true } });

    // Trocar o admin: o geral abre a mecânica e muda o perfil.
    await h.as('boss', created.id).patch(`/users/${created.owner.id}`, { profile: 'mecanico' }).expect(200);
    expect((await h.anon.get('/api/v1/me').set('Authorization', 'Bearer fb-dono|dono@moto.com')).body).toMatchObject({ role: 'editor', profile: 'mecanico' });

    // Sem dono também pode (cadastra depois).
    await h.as('boss').post('/admin/workspaces', { name: 'Moto Y' }).expect(201);
  });

  it('CS liberado pelo admin geral abre a oficina externa; sem liberação, não', async () => {
    const h = await createHarness();
    await h.db.insert(users).values({ id: 'cs', workspaceId: 'default', email: 'cs@x.com', name: 'CS', role: 'viewer', status: 'approved', profile: 'cs' });
    const cs = (path: string, ws?: string) => {
      const r = h.anon.get(`/api/v1${path}`).set('Authorization', 'Bearer cs|cs@x.com');
      return ws ? r.set('X-Workspace-Id', ws) : r;
    };

    expect((await cs('/me', 'other').expect(200)).body.workspace.id).toBe('default'); // sem liberação: fica na própria
    await h.as('boss').put('/admin/workspaces/other/access', { userIds: ['editor'] }).expect(400); // não é CS
    await h.as('admin').put('/admin/workspaces/other/access', { userIds: ['cs'] }).expect(403);
    await h.as('boss').put('/admin/workspaces/other/access', { userIds: ['cs'] }).expect(200);

    expect((await cs('/workspaces').expect(200)).body.map((w: { id: string }) => w.id).sort()).toEqual(['default', 'other']);
    expect((await cs('/me', 'other').expect(200)).body.workspace.id).toBe('other');
    const listing = (await h.as('boss').get('/admin/cs-access').expect(200)).body;
    expect(listing.access).toEqual([{ userId: 'cs', workspaceId: 'other' }]);

    await h.as('boss').put('/admin/workspaces/other/access', { userIds: [] }).expect(200);
    expect((await cs('/me', 'other').expect(200)).body.workspace.id).toBe('default');
  });
});
