import { describe, it, expect } from 'vitest';
import { createHarness } from '../test/apiHarness.js';
import { users } from '../db/schema.js';

const img = 'data:image/png;base64,AAAA';
const checkin = {
  plate: 'ABC1D23', model: 'CG 160', customerName: 'Locatário', franchiseName: 'Franquia X', km: 1200,
  photos: { front: img, back: img, left: img, right: img, odometer: img },
};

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
