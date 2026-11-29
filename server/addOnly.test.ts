import { describe, it, expect, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { createHarness } from './test/apiHarness.js';
import { motoCheckins, products, transactions, users, workspaceAccess, workspaces } from './db/schema.js';

type H = Awaited<ReturnType<typeof createHarness>>;

/**
 * Mecânica parceira ('other', externa; 'outsider' é o dono): só adiciona. A peça só sai do estoque
 * quando o CS da LocAgora autoriza a OS da moto com o comprovante do franqueado.
 */
describe('mecânica parceira só adiciona', () => {
  let h: H;
  const img = 'data:image/jpeg;base64,/9j/AAAA';
  const proof = { name: 'autorizacao.png', url: 'data:image/png;base64,iVBORw0KGgo=' };
  const asCs = (method: 'get' | 'post', path: string, body?: object) => {
    const r = h.anon[method](`/api/v1${path}`).set('Authorization', 'Bearer cs|cs@x.com').set('X-Workspace-Id', 'other');
    return body ? r.send(body) : r;
  };
  let partId: string;

  beforeEach(async () => {
    h = await createHarness();
    await h.db.update(workspaces).set({ external: true }).where(eq(workspaces.id, 'other'));
    await h.db.insert(users).values({ id: 'cs', workspaceId: 'default', email: 'cs@x.com', name: 'CS', role: 'viewer', status: 'approved', profile: 'cs' });
    await h.db.insert(workspaceAccess).values({ userId: 'cs', workspaceId: 'other' });
    partId = (await h.as('outsider').post('/products', { name: 'Pastilha', sku: 'P-1', quantity: 5, minQuantity: 0 }).expect(201)).body.id;
  });

  const qty = async () => (await h.db.select().from(products).where(eq(products.id, partId)))[0].quantity;

  it('adiciona peça e dá entrada; não exclui, não dá saída, não diminui a quantidade', async () => {
    const o = h.as('outsider');
    await o.post('/transactions', { productId: partId, type: 'in', quantity: 3 }).expect(201);
    expect(await qty()).toBe(8);
    expect((await o.post('/transactions', { productId: partId, type: 'out', quantity: 1 }).expect(403)).body.code).toBe('ADD_ONLY');
    await o.patch(`/products/${partId}`, { quantity: 2 }).expect(403);
    await o.patch(`/products/${partId}`, { quantity: 10, name: 'Pastilha dianteira' }).expect(200);
    await o.patch('/products/bulk', { ids: [partId], updates: { quantity: 0 } }).expect(403);
    await o.del(`/products/${partId}`).expect(403);
    await o.post('/backups/restore', { products: [], categories: [] }).expect(403);
    expect(await qty()).toBe(10);
  });

  it('não exclui categoria, serviço nem OS; OS comum não tira peça; configurações continuam liberadas', async () => {
    const o = h.as('outsider');
    const cat = (await o.post('/categories', { name: 'Freios' }).expect(201)).body;
    await o.del(`/categories/${cat.id}`).expect(403);
    const svc = (await o.post('/services', { name: 'Troca', price: 50, repasseType: 'fixed', repasseValue: 0 }).expect(201)).body;
    await o.del(`/services/${svc.id}`).expect(403);
    await o.post('/service-orders', {
      customerName: 'Ana', scheduledDate: '2026-10-07', items: [{ productId: partId, name: 'Pastilha', quantity: 1, price: 10, total: 10 }],
    }).expect(403);
    const os = (await o.post('/service-orders', { customerName: 'Ana', scheduledDate: '2026-10-07', items: [] }).expect(201)).body;
    await o.del(`/service-orders/${os.id}`).expect(403);
    await o.patch('/settings', { storeName: 'Outro nome' }).expect(200);
    await o.patch('/settings', { asaasWalletId: 'carteira-nova' }).expect(403); // carteira continua só da LocAgora
    await o.put('/manutencao/configuracao', { defaultMarginPercent: 10, netDailyRentalValue: 0 }).expect(403);
    expect(await qty()).toBe(5);
  });

  it('a peça sai só quando o CS autoriza com o comprovante do franqueado; a mecânica não autoriza sozinha', async () => {
    const o = h.as('outsider');
    const { id } = (await o.post('/moto-checkins', {
      plate: 'ABC1D23', model: 'CG 160', customerName: 'Ana', franchiseName: 'Sul', km: 1,
      photos: { front: img, back: img, left: img, right: img, odometer: img },
    }).expect(201)).body;
    await o.post(`/moto-checkins/${id}/actions`, {
      action: 'diagnose', estimatedMinutes: 30,
      items: [{ code: 'p-1', description: 'Pastilha', quantity: 2 }, { description: 'Óleo avulso', quantity: 1 }],
    }).expect(200);
    expect(await qty()).toBe(5); // pedir a peça não tira do estoque

    // Dono da mecânica tem tudo menos autorizar a própria OS.
    expect((await o.get('/me').expect(200)).body.permissions).toMatchObject({ canApproveOS: false, canManageOS: true });
    await o.post(`/moto-checkins/${id}/actions`, { action: 'authorize', proof }).expect(403);
    expect(await qty()).toBe(5);

    await asCs('post', `/moto-checkins/${id}/actions`, { action: 'authorize', proof }).expect(200);
    expect(await qty()).toBe(3);
    const [t] = await h.db.select().from(transactions).where(eq(transactions.productId, partId));
    expect(t).toMatchObject({ type: 'out', quantity: 2, workspaceId: 'other', userId: 'cs' });
    expect(t.reason).toContain('ABC1D23');
  });

  it('sem peça suficiente a autorização é desfeita (nada muda)', async () => {
    const o = h.as('outsider');
    const { id } = (await o.post('/moto-checkins', {
      plate: 'XYZ9K88', model: 'Fan', customerName: 'Bia', franchiseName: 'Sul', km: 1,
      photos: { front: img, back: img, left: img, right: img, odometer: img },
    }).expect(201)).body;
    await o.post(`/moto-checkins/${id}/actions`, { action: 'diagnose', estimatedMinutes: 30, items: [{ code: 'P-1', description: 'Pastilha', quantity: 9 }] }).expect(200);
    expect((await asCs('post', `/moto-checkins/${id}/actions`, { action: 'authorize', proof }).expect(400)).body.code).toBe('INSUFFICIENT_STOCK');
    expect(await qty()).toBe(5);
    const [row] = await h.db.select().from(motoCheckins).where(eq(motoCheckins.id, id));
    expect(row.status).toBe('aguardando_autorizacao');
  });

  it('Base da LocAgora e admin geral não têm a trava', async () => {
    const p = (await h.as('admin').post('/products', { name: 'Vela', quantity: 2, minQuantity: 0 }).expect(201)).body;
    await h.as('admin').post('/transactions', { productId: p.id, type: 'out', quantity: 1 }).expect(201);
    await h.as('admin').del(`/products/${p.id}`).expect(204);
    await h.as('boss', 'other').post('/transactions', { productId: partId, type: 'out', quantity: 1 }).expect(201);
    await h.as('boss', 'other').del(`/products/${partId}`).expect(204);
  });
});
