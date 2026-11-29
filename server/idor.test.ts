import { describe, it, expect, beforeEach } from 'vitest';
import { createHarness } from './test/apiHarness.js';
import {
  aiSearches, categories, motoCheckins, notifications, outsourcedOrders, partnerParts, partnerServicePrices, partnerWorkshops,
  products, serviceOrders, services, settings, users,
} from './db/schema.js';

type H = Awaited<ReturnType<typeof createHarness>>;
/** "MÉTODO /caminho → status" para a mensagem do expect. */
const label = (res: { status: number }) => {
  const { method, path } = (res as unknown as { req: { method: string; path: string } }).req;
  return `${method} ${path} → ${res.status}`;
};

/**
 * IDOR: o admin de outra oficina ('outsider') troca o id na URL por ids da oficina 'default'.
 * Nenhuma resposta pode trazer dado da 'default' e nada pode mudar no banco.
 */
describe('IDOR: ids de outra oficina', () => {
  let h: H;
  const SECRET = 'SEGREDO-DA-OFICINA-A';
  const img = 'data:image/jpeg;base64,/9j/AAAA';
  const ids: Record<string, string> = {};

  beforeEach(async () => {
    h = await createHarness();
    const a = h.as('admin');
    ids.product = (await a.post('/products', { name: SECRET, quantity: 1, minQuantity: 5 }).expect(201)).body.id;
    ids.category = (await a.post('/categories', { name: SECRET }).expect(201)).body.id;
    ids.service = (await a.post('/services', { name: SECRET, price: 100, repasseType: 'fixed', repasseValue: 0 }).expect(201)).body.id;
    ids.os = (await a.post('/service-orders', {
      customerName: SECRET, scheduledDate: '2026-10-07', totalAmount: 100,
      items: [{ productId: ids.product, name: SECRET, quantity: 1, price: 10, total: 10 }],
    }).expect(201)).body.id;
    ids.moto = (await a.post('/moto-checkins', {
      plate: 'ABC1D23', model: SECRET, customerName: SECRET, franchiseName: SECRET, km: 1,
      photos: { front: img, back: img, left: img, right: img, odometer: img },
    }).expect(201)).body.id;
    ids.workshop = (await a.post('/manutencao/oficinas', { name: SECRET, cnpj: '12345678000199' }).expect(201)).body.id;
    ids.partnerService = (await a.post(`/manutencao/oficinas/${ids.workshop}/servicos`, { description: SECRET, laborValue: 50, leadTimeDays: 1 }).expect(201)).body.id;
    ids.part = (await a.post('/manutencao/pecas', { code: 'P1', description: SECRET, negotiatedValue: 10 }).expect(201)).body.id;
    ids.outsourced = (await a.post('/manutencao/os', {
      plate: 'ABC1D23', workshopId: ids.workshop, notes: SECRET,
      items: [{ type: 'PECA', partId: ids.part, quantity: 1 }],
    }).expect(201)).body.id;
    ids.aiSearch = (await h.as('editor').post('/ai-searches', { query: SECRET, response: SECRET }).expect(201)).body.id;
    await a.patch('/settings', { storeName: SECRET, contactEmail: 'a@x.com' }).expect(200);
    const [n] = await h.db.select().from(notifications);
    ids.notification = n.id;
  });

  const snapshot = async () => JSON.stringify(await Promise.all([
    h.db.select().from(products), h.db.select().from(categories), h.db.select().from(services),
    h.db.select().from(serviceOrders), h.db.select().from(motoCheckins), h.db.select().from(partnerWorkshops),
    h.db.select().from(partnerServicePrices), h.db.select().from(partnerParts), h.db.select().from(outsourcedOrders),
    h.db.select().from(aiSearches), h.db.select().from(notifications), h.db.select().from(settings),
    h.db.select().from(users),
  ]));

  it('nenhuma rota com id alheio devolve dado nem altera nada', async () => {
    const before = await snapshot();
    const o = h.as('outsider');
    const calls = [
      o.get(`/moto-checkins/${ids.moto}`),
      o.post(`/moto-checkins/${ids.moto}/actions`, { action: 'diagnose', items: [{ description: 'x', quantity: 1 }] }),
      o.patch(`/products/${ids.product}`, { name: 'x' }),
      o.patch('/products/bulk', { ids: [ids.product], updates: { name: 'x', quantity: 0 } }),
      o.del(`/products/${ids.product}`),
      o.patch(`/categories/${ids.category}`, { name: 'x' }),
      o.del(`/categories/${ids.category}`),
      o.patch(`/services/${ids.service}`, { name: 'x', price: 1 }),
      o.del(`/services/${ids.service}`),
      o.patch(`/service-orders/${ids.os}`, { customerName: 'x', totalAmount: 1 }),
      o.post(`/service-orders/${ids.os}/charge`, { cpfCnpj: '12345678909' }),
      o.get(`/service-orders/${ids.os}/charge`),
      o.del(`/service-orders/${ids.os}`),
      o.post('/service-orders', { customerName: 'x', scheduledDate: '2026-10-07', serviceItems: [{ serviceId: ids.service, quantity: 1 }] }),
      o.post('/transactions', { productId: ids.product, type: 'in', quantity: 100 }),
      o.patch(`/notifications/${ids.notification}/read`, {}),
      o.del(`/notifications/${ids.notification}`),
      o.del(`/ai-searches/${ids.aiSearch}`),
      o.get(`/manutencao/oficinas/${ids.workshop}`),
      o.get(`/manutencao/oficinas/${ids.workshop}/servicos`),
      o.put(`/manutencao/oficinas/${ids.workshop}`, { name: 'x', cnpj: '12345678000199' }),
      o.patch(`/manutencao/oficinas/${ids.workshop}/status`, { active: false }),
      o.post(`/manutencao/oficinas/${ids.workshop}/servicos`, { description: 'x', laborValue: 1, leadTimeDays: 1 }),
      o.put(`/manutencao/servicos/${ids.partnerService}`, { description: 'x', laborValue: 1, leadTimeDays: 1 }),
      o.del(`/manutencao/servicos/${ids.partnerService}`),
      o.put(`/manutencao/pecas/${ids.part}`, { code: 'P1', description: 'x', negotiatedValue: 0 }),
      o.get(`/manutencao/os/${ids.outsourced}`),
      o.put(`/manutencao/os/${ids.outsourced}`, { plate: 'AAA1111', workshopId: ids.workshop, items: [] }),
      o.post(`/manutencao/os/${ids.outsourced}/cancelar`, {}),
      o.get(`/manutencao/os?oficina=${ids.workshop}`),
      // Item da outra oficina usado dentro de uma OS própria.
      o.post('/manutencao/os', { plate: 'AAA1111', workshopId: ids.workshop, items: [] }),
      o.patch('/users/editor', { name: 'x' }),
      o.del('/users/editor'),
      o.get('/settings'),
      // Header de oficina não vale para quem não é admin geral nem tem liberação.
      h.as('outsider', 'default').get('/products'),
      h.as('outsider', 'default').get(`/moto-checkins/${ids.moto}`),
    ];
    for (const res of await Promise.all(calls)) {
      const where = label(res);
      expect(JSON.stringify(res.body ?? ''), where).not.toContain(SECRET);
      expect([200, 201, 204, 400, 403, 404, 409], where).toContain(res.status);
      if (res.status === 200 && Array.isArray(res.body)) expect(res.body, where).toEqual([]);
    }
    expect(await snapshot()).toBe(before);
  });

  it('rotas do admin geral recusam admin comum', async () => {
    const o = h.as('outsider');
    for (const res of await Promise.all([
      o.get('/admin/overview'), o.get('/admin/cs-access'), o.get('/signups'), o.get('/access-requests'),
      o.patch('/admin/workspaces/default', { name: 'x' }),
      o.put('/admin/workspaces/default/access', { userIds: [] }),
      o.del('/admin/workspaces/default'),
      o.post('/signups/newbie/assign', { workspaceId: 'other', role: 'admin' }),
    ])) {
      expect(res.status, label(res)).toBe(403);
      expect(JSON.stringify(res.body)).not.toContain(SECRET);
    }
  });

  it('admin de outra Base não aprova quem pediu para entrar na default', async () => {
    await h.as('newbie').get('/me').expect(200);
    await h.as('newbie').post('/signup-request', { kind: 'internal', workspaceId: 'default' }).expect(200);
    expect((await h.as('outsider').get('/base-signups').expect(200)).body).toEqual([]);
    await h.as('outsider').post('/base-signups/newbie/approve', { profile: 'admin' }).expect(409);
    await h.as('outsider').post('/base-signups/newbie/reject', {}).expect(409);
    expect((await h.as('admin').get('/base-signups').expect(200)).body.map((u: { id: string }) => u.id)).toEqual(['newbie']);
  });

  it('ação desconhecida da OS terceirizada (ex.: __proto__) não passa', async () => {
    for (const action of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      const res = await h.as('admin').post(`/manutencao/os/${ids.outsourced}/${action}`, {});
      expect(res.status, action).toBe(404);
    }
  });
});
