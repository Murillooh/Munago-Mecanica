import { describe, it, expect } from 'vitest';
import { createHarness } from '../test/apiHarness.js';
import { eq } from 'drizzle-orm';
import { motoCheckins, users } from '../db/schema.js';

const img = 'data:image/png;base64,AAAA';
const checkin = {
  plate: 'ABC1D23', model: 'CG 160', customerName: 'Locatário', franchiseName: 'Franquia X', km: 1200,
  photos: { front: img, back: img, left: img, right: img, odometer: img },
};

describe('prazo automático (moto-checkins)', () => {
  it('diagnóstico sem prazo usa o padrão; depois de uma OS finalizada, aprende o tempo real', async () => {
    const h = await createHarness();
    const os = (await h.as('admin').post('/moto-checkins', checkin).expect(201)).body;
    const diag = (await h.as('admin').post(`/moto-checkins/${os.id}/actions`, { action: 'diagnose', items: [{ description: 'Troca de óleo', quantity: 1 }] }).expect(200)).body;
    expect(diag.estimatedMinutes).toBe(30);

    // OS terminou em 15 min: a próxima "troca de oleo" já vem com 15.
    await h.db.update(motoCheckins).set({ startedAt: new Date('2026-11-01T08:00:00Z'), finishedAt: new Date('2026-11-01T08:15:00Z') }).where(eq(motoCheckins.id, os.id));
    const est = (await h.as('admin').post('/moto-checkins/estimate', { items: [{ description: 'troca de oleo', quantity: 1 }] }).expect(200)).body;
    expect(est).toEqual({ minutes: 15, known: 1, total: 1 });
    await h.as('viewer').post('/moto-checkins/estimate', { items: [{ description: 'x', quantity: 1 }] }).expect(403);
  });
});

describe('oficina externa (moto-checkins)', () => {
  it('sem Front: mecânico faz a entrada, o diagnóstico pula o Estoque e ele mesmo entrega', async () => {
    const h = await createHarness();
    await h.db.insert(users).values({ id: 'mec', workspaceId: 'default', email: 'mec@x.com', name: 'Mec', role: 'editor', status: 'approved', profile: 'mecanico' });
    const mec = { Authorization: 'Bearer mec|mec@x.com' };

    // Base normal: entrada é do Front.
    await h.anon.post('/api/v1/moto-checkins').set(mec).send(checkin).expect(403);

    await h.as('admin').patch('/admin/workspaces/default', { external: true }).expect(403);
    await h.as('boss').patch('/admin/workspaces/default', { external: true }).expect(200);

    const me = (await h.anon.get('/api/v1/me').set(mec).expect(200)).body;
    expect(me.permissions.canCheckin).toBe(true);
    expect(me.workspace.external).toBe(true);

    const os = (await h.anon.post('/api/v1/moto-checkins').set(mec).send(checkin).expect(201)).body;
    const act = (b: object) => h.anon.post(`/api/v1/moto-checkins/${os.id}/actions`).set(mec).send(b);

    const diagnosed = (await act({ action: 'diagnose', estimatedMinutes: 30, items: [{ description: 'Pastilha de freio', quantity: 1 }] }).expect(200)).body;
    expect(diagnosed.status).toBe('aguardando_autorizacao');
    expect(diagnosed.items).toHaveLength(1);
    await act({ action: 'authorize', proof: { name: 'ok.png', url: img } }).expect(403); // autorização segue com o CS
  });
});
