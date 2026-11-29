import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { createHarness } from './test/apiHarness.js';
import { UNASSIGNED_WORKSPACE, notifications, products, serviceOrders, transactions, users, workspaces } from './db/schema.js';

type H = Awaited<ReturnType<typeof createHarness>>;

const product = (over: object = {}) => ({ name: 'Filtro de óleo', quantity: 5, minQuantity: 2, price: 39.9, ...over });

describe('API v1', () => {
  let h: H;
  beforeEach(async () => { h = await createHarness(); });

  describe('auth', () => {
    it('401 sem token', async () => {
      await request(h.app).get('/api/v1/products').expect(401);
    });
    it('pendente não lê produtos', async () => {
      await h.as('pending').get('/products').expect(403);
    });
    it('/me funciona para pendente e traz permissões efetivas', async () => {
      const res = await h.as('pending').get('/me').expect(200);
      expect(res.body).toMatchObject({ id: 'pending', status: 'pending', permissions: { canManageInventory: true } });
    });
  });

  describe('moto-checkins', () => {
    const img = 'data:image/jpeg;base64,/9j/AAAA';
    const checkin = (over: object = {}) => ({
      plate: 'abc1d23', model: 'Haojue DK 160', customerName: 'Ana Locatária', franchiseName: 'Locadora Sul', km: 15230, notes: 'Risco no tanque',
      photos: { front: img, back: img, left: img, right: img, odometer: img }, ...over,
    });

    it('mecânico registra; lista vem sem fotos e o item traz as fotos', async () => {
      const res = await h.as('editor').post('/moto-checkins', checkin()).expect(201);
      expect(res.body).toMatchObject({ plate: 'ABC1D23', km: 15230, createdByName: 'Editor' });
      expect(res.body.photos).toBeUndefined();
      expect(h.changes).toContain('motoCheckins');

      const list = await h.as('viewer').get('/moto-checkins').expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0].photos).toBeUndefined();
      expect((await h.as('viewer').get(`/moto-checkins/${res.body.id}`).expect(200)).body.photos.front).toBe(img);
    });

    it('exige as 5 fotos, recusa arquivo que não é imagem; viewer não registra; outra oficina não vê', async () => {
      await h.as('editor').post('/moto-checkins', checkin({ photos: { front: img } })).expect(400);
      await h.as('editor').post('/moto-checkins', checkin({ photos: { front: 'data:text/html;base64,PGI+', back: img, left: img, right: img, odometer: img } })).expect(400);
      await h.as('viewer').post('/moto-checkins', checkin()).expect(403);
      const { id } = (await h.as('editor').post('/moto-checkins', checkin())).body;
      expect((await h.as('outsider').get('/moto-checkins')).body).toHaveLength(0);
      await h.as('outsider').get(`/moto-checkins/${id}`).expect(404);
    });
  });

  describe('perfis e bases', () => {
    const img = 'data:image/jpeg;base64,/9j/AAAA';
    const checkin = { plate: 'XYZ9A88', model: 'Haojue DK 150', km: 900, customerName: 'João Locatário', franchiseName: 'Locadora Norte', photos: { front: img, back: img, left: img, right: img, odometer: img } };

    it('perfil define o que cada um faz; outra Base não vê as motos', async () => {
      const front = (await h.as('admin').patch('/users/editor', { profile: 'recepcao' }).expect(200)).body;
      expect(front).toMatchObject({ role: 'viewer', profile: 'recepcao', permissions: { canCheckin: true, canManageOS: false } });
      await h.as('editor').post('/moto-checkins', { ...checkin, customerName: '' }).expect(400);
      await h.as('editor').post('/moto-checkins', { ...checkin, franchiseName: '' }).expect(400);
      const c1 = (await h.as('editor').post('/moto-checkins', checkin).expect(201)).body;
      expect(c1).toMatchObject({ customerName: 'João Locatário', franchiseName: 'Locadora Norte', workspaceId: 'default' });

      // Outra Base (outra oficina/workspace) não enxerga nada
      expect((await h.as('outsider').get('/moto-checkins')).body).toHaveLength(0);
      await h.as('outsider').get(`/moto-checkins/${c1.id}`).expect(404);
      await h.as('outsider').post(`/moto-checkins/${c1.id}/actions`, { action: 'diagnose', items: [{ description: 'x', quantity: 1 }], estimatedMinutes: 30 }).expect(404);

      // Mecânico não recebe moto (é o Front); gestor só lê
      const mec = (await h.as('admin').patch('/users/editor', { profile: 'mecanico' }).expect(200)).body;
      expect(mec).toMatchObject({ role: 'editor', permissions: { canCheckin: false, canManageOS: true, canManageInventory: false } });
      await h.as('editor').post('/moto-checkins', checkin).expect(403);
      await h.as('admin').patch('/users/viewer', { profile: 'gestor' }).expect(200);
      await h.as('viewer').post('/moto-checkins', checkin).expect(403);
      expect((await h.as('viewer').get('/moto-checkins')).body).toHaveLength(1);
      await h.as('editor').post('/products', { name: 'Peça', quantity: 1, minQuantity: 0 }).expect(403);
    });

    it('fluxo da OS da moto: front → mecânico → estoque → CS → manutenção com cronômetro', async () => {
      await h.as('admin').patch('/users/editor', { profile: 'mecanico' }).expect(200);
      await h.as('admin').patch('/users/viewer', { profile: 'cs' }).expect(200);
      const { id } = (await h.as('admin').post('/moto-checkins', { ...checkin, notes: 'Risco no tanque' }).expect(201)).body;
      const act = (who: 'admin' | 'editor' | 'viewer', body: object) => h.as(who).post(`/moto-checkins/${id}/actions`, body);

      await act('viewer', { action: 'diagnose', items: [{ description: 'x', quantity: 1 }] }).expect(403);
      await act('editor', { action: 'diagnose' }).expect(400);
      const items = [{ code: 'DK-FRE-001', description: 'Pastilha de freio', quantity: 1, purpose: 'Freio gasto' }, { description: 'Óleo 4T', quantity: 1 }];
      await act('editor', { action: 'diagnose', items, estimatedMinutes: 120 }).expect(400);
      // Prazo automático: 2 serviços ainda sem histórico = 2 × 30 min.
      const diag = (await act('editor', { action: 'diagnose', items }).expect(200)).body;
      expect(diag).toMatchObject({ status: 'aguardando_estoque', estimatedMinutes: 60 });
      await act('editor', { action: 'stock_ok' }).expect(403);
      const missing = (await act('admin', { action: 'stock_missing', available: [true, false], note: 'Sem óleo' }).expect(200)).body;
      expect(missing).toMatchObject({ status: 'aguardando_peca', items: [{ available: true }, { available: false }] });
      expect((await act('admin', { action: 'stock_ok' }).expect(200)).body.status).toBe('aguardando_autorizacao');
      await act('viewer', { action: 'reject' }).expect(400);
      // CS recebeu o aviso da OS que chegou para ele; mecânico não recebe o do CS
      const csNotes = (await h.as('viewer').get('/notifications').expect(200)).body;
      expect(csNotes).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'moto_os', target: 'canApproveOS', refId: id })]));
      expect(csNotes.every((n: { target: string }) => n.target === 'canApproveOS')).toBe(true);
      expect((await h.as('editor').get('/notifications')).body.some((n: { target: string }) => n.target === 'canApproveOS')).toBe(false);
      const asked = (await act('viewer', { action: 'request_auth', note: 'Enviado por WhatsApp' }).expect(200)).body;
      expect(asked.status).toBe('aguardando_autorizacao');
      await act('viewer', { action: 'authorize' }).expect(400);
      await act('viewer', { action: 'authorize', proof: { name: 'x.html', url: 'data:text/html;base64,PGI+' } }).expect(400);
      const proof = { name: 'autorizacao.pdf', url: 'data:application/pdf;base64,JVBERi0=' };
      expect((await act('viewer', { action: 'authorize', proof }).expect(200)).body.status).toBe('autorizada');
      expect((await h.as('editor').get('/notifications')).body[0]).toMatchObject({ target: 'canManageOS', message: expect.stringContaining('pode iniciar') });
      await act('editor', { action: 'finish' }).expect(409);
      const started = (await act('editor', { action: 'start' }).expect(200)).body;
      expect(started.startedAt).toBeTruthy();
      await act('editor', { action: 'start' }).expect(409);
      await act('editor', { action: 'finish', note: 'Trocado' }).expect(400);
      await act('editor', { action: 'finish', photos: [img] }).expect(400);
      const done = (await act('editor', { action: 'finish', note: 'Pastilha e óleo trocados', photos: [img, img] }).expect(200)).body;
      expect(done.status).toBe('finalizada');
      expect(new Date(done.finishedAt).getTime()).toBeGreaterThanOrEqual(new Date(started.startedAt).getTime());
      expect(done.events.map((e: { type: string }) => e.type)).toEqual(['recebida', 'diagnose', 'stock_missing', 'stock_ok', 'request_auth', 'authorize', 'start', 'finish']);
      expect(done.events[0]).toMatchObject({ byName: 'Admin', note: 'Risco no tanque' });
      expect((await h.as('editor').get(`/moto-checkins/${id}`)).body.photos).toMatchObject({ front: img, final: [img, img], authProof: { name: 'autorizacao.pdf' } });
      // Front entrega ao locatário
      await act('editor', { action: 'deliver' }).expect(403);
      await h.as('admin').patch('/users/viewer', { profile: 'recepcao' }).expect(200);
      const delivered = (await act('viewer', { action: 'deliver', note: 'Retirada pelo locatário' }).expect(200)).body;
      expect(delivered.status).toBe('entregue');
      await act('viewer', { action: 'deliver' }).expect(409);
    });

    it('só admin dá perfil de administrador', async () => {
      await h.as('admin').patch('/users/editor', { profile: 'gestor' }).expect(200);
      await h.as('admin').patch('/users/viewer', { profile: 'admin' }).expect(200);
      expect((await h.as('viewer').get('/me')).body).toMatchObject({ role: 'admin' });
    });
  });

  describe('products', () => {
    it('editor cria, lista, edita e exclui', async () => {
      const created = await h.as('editor').post('/products', product()).expect(201);
      expect(created.body).toMatchObject({ name: 'Filtro de óleo', quantity: 5, price: 39.9, status: 'ativo' });
      expect(h.changes).toContain('products');

      const list = await h.as('viewer').get('/products').expect(200);
      expect(list.body).toHaveLength(1);

      const upd = await h.as('editor').patch(`/products/${created.body.id}`, { name: 'Filtro X' }).expect(200);
      expect(upd.body.name).toBe('Filtro X');

      await h.as('editor').del(`/products/${created.body.id}`).expect(204);
      expect((await h.as('viewer').get('/products')).body).toHaveLength(0);
    });

    it('PATCH parcial não reseta campos com default (status)', async () => {
      const { id } = (await h.as('editor').post('/products', product({ status: 'inativo' }))).body;
      const res = await h.as('editor').patch(`/products/${id}`, { name: 'Outro' }).expect(200);
      expect(res.body.status).toBe('inativo');
    });

    it('viewer não cria', async () => {
      await h.as('viewer').post('/products', product()).expect(403);
    });

    it('valida payload', async () => {
      const res = await h.as('editor').post('/products', { name: '', quantity: 'x' }).expect(400);
      expect(res.body.code).toBe('VALIDATION');
    });

    it('bloqueia quantidade negativa quando configurado', async () => {
      await h.as('editor').post('/products', product({ quantity: -1 })).expect(400);
      await h.as('admin').patch('/settings', { allowNegativeStock: true }).expect(200);
      await h.as('editor').post('/products', product({ quantity: -1 })).expect(201);
    });

    it('bulk insert e bulk update', async () => {
      const res = await h.as('editor').post('/products/bulk', [product({ name: 'A' }), product({ name: 'B' })]).expect(201);
      const ids = res.body.map((p: { id: string }) => p.id);
      await h.as('editor').patch('/products/bulk', { ids, updates: { status: 'inativo' } }).expect(204);
      const all = (await h.as('viewer').get('/products')).body;
      expect(all.map((p: { status: string }) => p.status)).toEqual(['inativo', 'inativo']);
    });
  });

  describe('transactions (estoque)', () => {
    let productId: string;
    beforeEach(async () => {
      productId = (await h.as('editor').post('/products', product({ quantity: 5, minQuantity: 2 }))).body.id;
      h.changes.length = 0;
    });

    it('entrada soma e saída subtrai, usando usuário autenticado', async () => {
      await h.as('editor').post('/transactions', { productId, type: 'in', quantity: 3, reason: 'Compra', userId: 'forjado' }).expect(201);
      const out = await h.as('editor').post('/transactions', { productId, type: 'out', quantity: 4 }).expect(201);
      expect(out.body).toMatchObject({ newQty: 4, lowStock: false });

      const txs = await h.db.select().from(transactions);
      expect(txs).toHaveLength(2);
      expect(txs.every((t) => t.userId === 'editor' && t.userName === 'Editor')).toBe(true);
      expect(h.changes).toEqual(expect.arrayContaining(['transactions', 'products']));
    });

    it('saída maior que estoque falha sem gravar nada', async () => {
      const res = await h.as('editor').post('/transactions', { productId, type: 'out', quantity: 6 }).expect(400);
      expect(res.body.code).toBe('INSUFFICIENT_STOCK');
      expect(await h.db.select().from(transactions)).toHaveLength(0);
      const [p] = await h.db.select().from(products).where(eq(products.id, productId));
      expect(p.quantity).toBe(5);
    });

    it('cruzar o mínimo cria uma notificação, sem duplicar enquanto não lida', async () => {
      const r1 = await h.as('editor').post('/transactions', { productId, type: 'out', quantity: 3 }).expect(201);
      expect(r1.body).toMatchObject({ newQty: 2, lowStock: true });
      await h.as('editor').post('/transactions', { productId, type: 'out', quantity: 1 }).expect(201);
      const notes = await h.db.select().from(notifications);
      expect(notes).toHaveLength(1);
      expect(notes[0].message).toContain('Filtro de óleo');
      expect(h.changes).toContain('notifications');
    });

    it('viewer não movimenta', async () => {
      await h.as('viewer').post('/transactions', { productId, type: 'in', quantity: 1 }).expect(403);
    });

    it('quantidade precisa ser inteiro positivo', async () => {
      await h.as('editor').post('/transactions', { productId, type: 'in', quantity: 0 }).expect(400);
    });

    it('lista em ordem decrescente', async () => {
      await h.as('editor').post('/transactions', { productId, type: 'in', quantity: 1, reason: 'primeira' });
      await h.as('editor').post('/transactions', { productId, type: 'in', quantity: 1, reason: 'segunda' });
      const list = (await h.as('viewer').get('/transactions')).body;
      expect(list.map((t: { reason: string }) => t.reason)).toEqual(['segunda', 'primeira']);
    });
  });

  describe('service orders', () => {
    let a: string;
    let b: string;
    beforeEach(async () => {
      a = (await h.as('editor').post('/products', product({ name: 'A', quantity: 10 }))).body.id;
      b = (await h.as('editor').post('/products', product({ name: 'B', quantity: 1 }))).body.id;
    });

    const os = (items: object[]) => ({
      customerName: 'João', vehiclePlate: 'ABC1D23', scheduledDate: '2026-10-06T10:00',
      items, generalLaborCost: 50, totalLaborCost: 50, totalPartsCost: 100, totalAmount: 150,
    });
    const item = (productId: string, quantity: number) =>
      ({ productId, name: 'Peça', quantity, price: 10, laborCost: 0, total: 10 * quantity });

    it('cria OS, baixa estoque e registra movimentações', async () => {
      const res = await h.as('editor').post('/service-orders', os([item(a, 2), item(b, 1)])).expect(201);
      expect(res.body).toMatchObject({ customerName: 'João', createdBy: 'editor', status: 'draft', maintenanceType: 'corretiva' });

      const qty = Object.fromEntries((await h.db.select().from(products)).map((p) => [p.id, p.quantity]));
      expect(qty).toEqual({ [a]: 8, [b]: 0 });
      const txs = await h.db.select().from(transactions);
      expect(txs).toHaveLength(2);
      expect(txs[0].reason).toBe(`Ordem de Serviço #${res.body.id.slice(-6).toUpperCase()}`);
    });

    it('um item sem estoque desfaz a OS inteira', async () => {
      await h.as('editor').post('/service-orders', os([item(a, 2), item(b, 5)])).expect(400);
      expect(await h.db.select().from(serviceOrders)).toHaveLength(0);
      expect(await h.db.select().from(transactions)).toHaveLength(0);
      const [pa] = await h.db.select().from(products).where(eq(products.id, a));
      expect(pa.quantity).toBe(10);
    });

    it('edita status mas não itens; exclui', async () => {
      const id = (await h.as('editor').post('/service-orders', os([item(a, 1)]))).body.id;
      const upd = await h.as('editor').patch(`/service-orders/${id}`, { status: 'completed', completionDate: '2026-10-07' }).expect(200);
      expect((await h.as('editor').patch(`/service-orders/${id}`, { maintenanceType: 'preventiva' }).expect(200)).body.maintenanceType).toBe('preventiva');
      await h.as('editor').patch(`/service-orders/${id}`, { maintenanceType: 'outra' }).expect(400);
      expect(upd.body).toMatchObject({ status: 'completed', totalAmount: 150, generalLaborCost: 50 });
      await h.as('editor').patch(`/service-orders/${id}`, { items: [] }).expect(400);
      await h.as('viewer').del(`/service-orders/${id}`).expect(403);
      await h.as('editor').del(`/service-orders/${id}`).expect(204);
    });

    describe('repasse por serviço', () => {
      // Revisão R$ 100 com R$ 10 fixos para a empresa; Alinhamento R$ 50 com 20% (R$ 10 por unidade).
      let rev: string;
      let ali: string;
      beforeEach(async () => {
        rev = (await h.as('boss').post('/services', { name: 'Revisão', price: 100, repasseType: 'fixed', repasseValue: 10 }).expect(201)).body.id;
        ali = (await h.as('boss').post('/services', { name: 'Alinhamento', price: 50, repasseType: 'percent', repasseValue: 20 }).expect(201)).body.id;
      });
      // Peças 100 + mão de obra 50 + serviços (100 + 2×50) = 350; repasse 10 + 2×10 = 30.
      const withServices = () => ({
        ...os([item(a, 1)]), totalAmount: 350,
        serviceItems: [{ serviceId: rev, quantity: 1 }, { serviceId: ali, quantity: 2 }],
      });

      it('valor e repasse vêm do catálogo; ao pagar, empresa recebe a soma dos repasses', async () => {
        const res = await h.as('editor').post('/service-orders', withServices()).expect(201);
        expect(res.body).toMatchObject({ repasseAmount: 30, companyAmount: null, workshopAmount: null });
        expect(res.body.serviceItems).toEqual([
          expect.objectContaining({ serviceId: rev, name: 'Revisão', price: 100, quantity: 1, repasseAmount: 10 }),
          expect.objectContaining({ serviceId: ali, name: 'Alinhamento', price: 50, quantity: 2, repasseAmount: 20 }),
        ]);
        const paid = await h.as('boss').patch(`/service-orders/${res.body.id}`, { status: 'paid' }).expect(200);
        expect(paid.body).toMatchObject({ companyAmount: 30, workshopAmount: 320 });
        expect(paid.body.paidAt).toBeTruthy();
      });

      it('o navegador não define preço nem repasse do serviço', async () => {
        const body = { ...withServices(), serviceItems: [{ serviceId: rev, quantity: 1, price: 1, repasseAmount: 0 }] };
        const res = await h.as('editor').post('/service-orders', { ...body, totalAmount: 250 }).expect(201);
        expect(res.body.serviceItems[0]).toMatchObject({ price: 100, repasseAmount: 10 });
        expect(res.body.repasseAmount).toBe(10);
      });

      it('OS sem serviços: tudo fica com a mecânica', async () => {
        const res = await h.as('boss').post('/service-orders', { ...os([item(a, 1)]), status: 'paid' }).expect(201);
        expect(res.body).toMatchObject({ repasseAmount: 0, companyAmount: 0, workshopAmount: 150 });
      });

      it('mudar o serviço no catálogo não altera OS já criada', async () => {
        const id = (await h.as('editor').post('/service-orders', withServices())).body.id;
        await h.as('boss').patch(`/services/${rev}`, { price: 500, repasseValue: 99 }).expect(200);
        const paid = await h.as('boss').patch(`/service-orders/${id}`, { status: 'paid' }).expect(200);
        expect(paid.body.companyAmount).toBe(30);
      });

      it('trocar serviços da OS recalcula o repasse; sair de pago limpa e voltar recalcula', async () => {
        const id = (await h.as('editor').post('/service-orders', withServices())).body.id;
        const upd = await h.as('editor').patch(`/service-orders/${id}`, { serviceItems: [{ serviceId: rev, quantity: 3 }], totalAmount: 450 }).expect(200);
        expect(upd.body).toMatchObject({ repasseAmount: 30 });
        expect(upd.body.serviceItems).toHaveLength(1);
        await h.as('boss').patch(`/service-orders/${id}`, { status: 'paid' }).expect(200);
        const back = await h.as('boss').patch(`/service-orders/${id}`, { status: 'completed' }).expect(200);
        expect(back.body).toMatchObject({ companyAmount: null, workshopAmount: null, paidAt: null });
        const again = await h.as('boss').patch(`/service-orders/${id}`, { status: 'paid' }).expect(200);
        expect(again.body).toMatchObject({ companyAmount: 30, workshopAmount: 420 });
      });

      it('serviço de outra oficina não entra; total menor que o repasse → 400', async () => {
        const alheio = (await h.as('outsider').post('/services', { name: 'X', price: 10, repasseType: 'fixed', repasseValue: 1 })).body.id;
        await h.as('editor').post('/service-orders', { ...os([]), serviceItems: [{ serviceId: alheio, quantity: 1 }] }).expect(404);
        await h.as('editor').post('/service-orders', { ...withServices(), totalAmount: 20 }).expect(400);
      });
    });
  });

  describe('serviços (catálogo da mecânica)', () => {
    const svc = (over: object = {}) => ({ name: 'Troca de óleo', price: 100, repasseType: 'fixed', repasseValue: 10, ...over });

    it('editor cria, lista, edita e exclui; viewer só lê', async () => {
      const id = (await h.as('boss').post('/services', svc()).expect(201)).body.id;
      expect((await h.as('viewer').get('/services').expect(200)).body).toEqual([expect.objectContaining({ id, name: 'Troca de óleo', price: 100, repasseType: 'fixed', repasseValue: 10 })]);
      await h.as('viewer').post('/services', svc()).expect(403);
      expect((await h.as('editor').patch(`/services/${id}`, { name: 'Troca de óleo e filtro', price: 120 }).expect(200)).body).toMatchObject({ price: 120, repasseValue: 10 });
      expect((await h.as('boss').patch(`/services/${id}`, { repasseType: 'percent', repasseValue: 15 }).expect(200)).body).toMatchObject({ repasseType: 'percent', repasseValue: 15 });
      await h.as('editor').del(`/services/${id}`).expect(204);
      expect((await h.as('editor').get('/services')).body).toEqual([]);
      expect(h.changes).toContain('services');
    });

    it('repasse não passa do preço (fixo) nem de 100% (percentual)', async () => {
      await h.as('boss').post('/services', svc({ repasseValue: 101 })).expect(400);
      await h.as('boss').post('/services', svc({ repasseType: 'percent', repasseValue: 120 })).expect(400);
      const id = (await h.as('boss').post('/services', svc())).body.id;
      await h.as('editor').patch(`/services/${id}`, { price: 5 }).expect(400);
    });

    it('a oficina não define nem altera o próprio repasse', async () => {
      // Cadastro pela oficina ignora o repasse enviado.
      const own = (await h.as('admin').post('/services', svc({ repasseValue: 50 })).expect(201)).body;
      expect(own).toMatchObject({ repasseType: 'fixed', repasseValue: 0 });
      const id = (await h.as('boss').post('/services', svc()).expect(201)).body.id;
      expect((await h.as('admin').patch(`/services/${id}`, { repasseValue: 0 }).expect(403)).body.code).toBe('REPASSE_LOCKED');
      await h.as('admin').patch(`/services/${id}`, { repasseType: 'percent', repasseValue: 10 }).expect(403);
      // Reenviar o mesmo repasse (formulário inteiro) é permitido.
      await h.as('admin').patch(`/services/${id}`, { name: 'Óleo', repasseType: 'fixed', repasseValue: 10 }).expect(200);
    });

    it('cada oficina vê só os próprios serviços', async () => {
      const id = (await h.as('boss').post('/services', svc())).body.id;
      expect((await h.as('outsider').get('/services')).body).toEqual([]);
      await h.as('outsider').patch(`/services/${id}`, { price: 1 }).expect(404);
      await h.as('outsider').del(`/services/${id}`).expect(204);
      expect((await h.as('editor').get('/services')).body).toHaveLength(1);
    });
  });

  describe('cobrança da OS (Asaas com split)', () => {
    const doc = '529.982.247-25';
    /** OS de R$ 40 com um serviço de R$ 40 cujo repasse é `repasse` (padrão R$ 10: oficina 30, empresa 10). */
    const newOS = async (repasse: { repasseType: 'fixed' | 'percent'; repasseValue: number } | null = { repasseType: 'fixed', repasseValue: 10 }) => {
      const serviceItems = repasse
        ? [{ serviceId: (await h.as('boss').post('/services', { name: 'Revisão', price: 40, ...repasse }).expect(201)).body.id, quantity: 1 }]
        : [];
      return (await h.as('admin').post('/service-orders', {
        customerName: 'Ana', customerPhone: '11999990000', scheduledDate: '2026-10-20', items: [], serviceItems, totalAmount: 40,
      }).expect(201)).body;
    };
    const setup = async (repasse?: Parameters<typeof newOS>[0]) => {
      await h.as('boss').patch('/settings', { asaasWalletId: 'wallet-oficina' }).expect(200);
      return newOS(repasse);
    };

    it('sem carteira da mecânica configurada não cobra', async () => {
      const os = await newOS();
      const res = await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc }).expect(400);
      expect(res.body.code).toBe('WALLET_MISSING');
      expect(h.payments.createCharge).not.toHaveBeenCalled();
    });

    it('cria a cobrança com a parte da oficina indo para a carteira dela', async () => {
      const os = await setup();
      const res = await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc }).expect(201);
      expect(res.body).toMatchObject({ status: 'PENDING', paymentUrl: 'https://pague.test/pay-1', pix: { payload: 'pix-copia-e-cola' } });
      expect(h.payments.createCharge).toHaveBeenCalledWith(expect.objectContaining({
        value: 40, cpfCnpj: '52998224725', customerName: 'Ana', externalReference: os.id,
        split: { walletId: 'wallet-oficina', percent: 75 },
      }));
      const [row] = await h.db.select().from(serviceOrders).where(eq(serviceOrders.id, os.id));
      expect(row).toMatchObject({ asaasPaymentId: 'pay-1', paymentUrl: 'https://pague.test/pay-1', status: 'draft' });
    });

    it('cobrar de novo devolve a mesma cobrança', async () => {
      const os = await setup();
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc }).expect(201);
      const again = await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc }).expect(201);
      expect(again.body.paymentUrl).toBe('https://pague.test/pay-1');
      expect(h.payments.createCharge).toHaveBeenCalledTimes(1);
    });

    it('repasse de 100%: cobra sem split e sem exigir carteira', async () => {
      const os = await newOS({ repasseType: 'percent', repasseValue: 100 });
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc }).expect(201);
      expect(h.payments.createCharge).toHaveBeenCalledWith(expect.objectContaining({ split: undefined }));
    });

    it('sem serviços: a oficina recebe 100%', async () => {
      const os = await setup(null);
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc }).expect(201);
      expect(h.payments.createCharge).toHaveBeenCalledWith(expect.objectContaining({ split: { walletId: 'wallet-oficina', percent: 100 } }));
    });

    it('valida CPF/CNPJ, valor e situação da OS; respeita permissão e oficina', async () => {
      const os = await setup();
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: '123' }).expect(400);
      const zero = (await h.as('admin').post('/service-orders', { customerName: 'B', scheduledDate: '2026-10-20', items: [], totalAmount: 0 })).body;
      await h.as('admin').post(`/service-orders/${zero.id}/charge`, { cpfCnpj: doc }).expect(400);
      await h.as('boss').patch(`/service-orders/${os.id}`, { status: 'paid' }).expect(200);
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc }).expect(409);
      const other = await newOS();
      await h.as('viewer').post(`/service-orders/${other.id}/charge`, { cpfCnpj: doc }).expect(403);
      await h.as('outsider').post(`/service-orders/${other.id}/charge`, { cpfCnpj: doc }).expect(404);
    });

    it('verificar: pagamento recebido marca a OS como paga e congela o repasse', async () => {
      const os = await setup();
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc });
      expect((await h.as('editor').get(`/service-orders/${os.id}/charge`).expect(200)).body.status).toBe('PENDING');
      h.paymentStatus.set('pay-1', 'RECEIVED');
      const res = await h.as('editor').get(`/service-orders/${os.id}/charge`).expect(200);
      expect(res.body.status).toBe('RECEIVED');
      const [row] = await h.db.select().from(serviceOrders).where(eq(serviceOrders.id, os.id));
      expect(row).toMatchObject({ status: 'paid', companyAmount: 10, workshopAmount: 30 });
      expect(row.paidAt).toBeTruthy();
      expect(h.changes).toContain('serviceOrders');
    });

    it('com cobrança emitida o valor da OS não muda', async () => {
      const os = await setup();
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc });
      expect((await h.as('admin').patch(`/service-orders/${os.id}`, { totalAmount: 99 }).expect(409)).body.code).toBe('CHARGE_EXISTS');
      await h.as('admin').patch(`/service-orders/${os.id}`, { totalAmount: 40, observations: 'ok' }).expect(200);
    });

    it('OS sem cobrança → 404 ao verificar', async () => {
      const os = await setup();
      await h.as('admin').get(`/service-orders/${os.id}/charge`).expect(404);
    });

    it('webhook do Asaas: exige o token e marca a OS como paga', async () => {
      const os = await setup();
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc });
      const event = { event: 'PAYMENT_RECEIVED', payment: { id: 'pay-1', externalReference: os.id, status: 'RECEIVED' } };
      h.paymentStatus.set('pay-1', 'RECEIVED');
      await request(h.app).post('/api/v1/asaas/webhook').send(event).expect(401);
      await request(h.app).post('/api/v1/asaas/webhook').set('asaas-access-token', 'errado').send(event).expect(401);
      await request(h.app).post('/api/v1/asaas/webhook').set('asaas-access-token', 'whk-test').send(event).expect(200);
      const [row] = await h.db.select().from(serviceOrders).where(eq(serviceOrders.id, os.id));
      expect(row).toMatchObject({ status: 'paid', companyAmount: 10, workshopAmount: 30 });
      // Evento repetido ou de cobrança desconhecida não quebra.
      await request(h.app).post('/api/v1/asaas/webhook').set('asaas-access-token', 'whk-test').send(event).expect(200);
      await request(h.app).post('/api/v1/asaas/webhook').set('asaas-access-token', 'whk-test')
        .send({ event: 'PAYMENT_RECEIVED', payment: { id: 'nao-existe' } }).expect(200);
    });

    it('webhook não confia no corpo: confere status e valor no Asaas', async () => {
      const os = await setup();
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc });
      const hook = () => request(h.app).post('/api/v1/asaas/webhook').set('asaas-access-token', 'whk-test')
        .send({ event: 'PAYMENT_RECEIVED', payment: { id: 'pay-1', status: 'RECEIVED', value: 40 } }).expect(200);
      const status = async () => (await h.db.select().from(serviceOrders).where(eq(serviceOrders.id, os.id)))[0].status;
      // Asaas diz que ainda está pendente: não baixa, mesmo com o corpo dizendo "recebido".
      await hook();
      expect(await status()).toBe('draft');
      // Pago com valor diferente do total da OS: não baixa.
      h.paymentStatus.set('pay-1', 'RECEIVED');
      h.paymentValue.set('pay-1', 1);
      await hook();
      expect(await status()).toBe('draft');
      h.paymentValue.set('pay-1', 40);
      await hook();
      expect(await status()).toBe('paid');
    });

    it('repasse mínimo da oficina vale mesmo sem serviços (só mão de obra)', async () => {
      await h.as('boss').patch('/settings', { asaasWalletId: 'wallet-oficina', repasseMinPercent: 20 }).expect(200);
      const os = await newOS(null);
      expect(os.repasseAmount).toBe(8);
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc }).expect(201);
      expect(h.payments.createCharge).toHaveBeenCalledWith(expect.objectContaining({ split: { walletId: 'wallet-oficina', percent: 80 } }));
      // Serviço com repasse maior que o mínimo: vale o do serviço.
      const withService = await newOS({ repasseType: 'fixed', repasseValue: 10 });
      expect(withService.repasseAmount).toBe(10);
      // Edição do total recalcula o mínimo.
      const edited = (await h.as('admin').patch(`/service-orders/${withService.id}`, { totalAmount: 100 }).expect(200)).body;
      expect(edited.repasseAmount).toBe(20);
      // Mínimo novo não vale retroativo para OS com cobrança emitida.
      await h.as('boss').patch('/settings', { repasseMinPercent: 50 }).expect(200);
      expect((await h.as('admin').patch(`/service-orders/${os.id}`, { status: 'completed' }).expect(200)).body.repasseAmount).toBe(8);
    });

    it('OS paga: total não pode cair abaixo do repasse congelado', async () => {
      await h.as('boss').patch('/settings', { repasseMinPercent: 50 }).expect(200);
      const os = await newOS(null);
      await h.as('boss').patch(`/service-orders/${os.id}`, { status: 'paid' }).expect(200);
      expect((await h.as('admin').patch(`/service-orders/${os.id}`, { totalAmount: 5 }).expect(400)).body.code).toBe('INVALID_TOTAL');
    });

    it('oficina não marca nem desmarca "paga" na mão: só pelo Asaas', async () => {
      const os = await setup();
      expect((await h.as('admin').patch(`/service-orders/${os.id}`, { status: 'paid' }).expect(403)).body.code).toBe('PAYMENT_VIA_ASAAS');
      await h.as('admin').post('/service-orders', { customerName: 'B', scheduledDate: '2026-10-20', items: [], totalAmount: 10, status: 'paid' }).expect(403);
      // Pago pelo Asaas: a oficina não volta a etapa, mas pode salvar a OS (status igual) e editar observações.
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc });
      h.paymentStatus.set('pay-1', 'RECEIVED');
      await h.as('admin').get(`/service-orders/${os.id}/charge`).expect(200);
      await h.as('admin').patch(`/service-orders/${os.id}`, { status: 'paid', observations: 'entregue' }).expect(200);
      await h.as('admin').patch(`/service-orders/${os.id}`, { status: 'completed' }).expect(403);
    });

    it('webhook: Asaas fora do ar → 503 para ele reenviar', async () => {
      const os = await setup();
      await h.as('admin').post(`/service-orders/${os.id}/charge`, { cpfCnpj: doc });
      vi.mocked(h.payments.getCharge).mockRejectedValueOnce(new Error('timeout'));
      await request(h.app).post('/api/v1/asaas/webhook').set('asaas-access-token', 'whk-test')
        .send({ event: 'PAYMENT_RECEIVED', payment: { id: 'pay-1' } }).expect(503);
    });
  });

  describe('categories', () => {
    it('renomear propaga para produtos; excluir com produto vinculado falha', async () => {
      const cat = (await h.as('editor').post('/categories', { name: 'Filtros' }).expect(201)).body;
      await h.as('editor').post('/products', product({ category: 'Filtros' }));
      await h.as('editor').patch(`/categories/${cat.id}`, { name: 'Filtros e Óleos' }).expect(200);
      const [p] = await h.db.select().from(products);
      expect(p.category).toBe('Filtros e Óleos');
      const res = await h.as('editor').del(`/categories/${cat.id}`).expect(409);
      expect(res.body.code).toBe('CATEGORY_IN_USE');
    });

    it('nome duplicado → 409', async () => {
      await h.as('editor').post('/categories', { name: 'Filtros' }).expect(201);
      await h.as('editor').post('/categories', { name: 'Filtros' }).expect(409);
    });
  });

  describe('settings', () => {
    it('defaults, merge e só admin altera', async () => {
      const def = await h.as('viewer').get('/settings').expect(200);
      expect(def.body).toMatchObject({ storeName: 'LocAgora Mecânica', allowNegativeStock: false });
      await h.as('editor').patch('/settings', { storeName: 'X' }).expect(403);
      await h.as('admin').patch('/settings', { storeName: 'Oficina' }).expect(200);
      await h.as('admin').patch('/settings', { accentColor: '#ff0000' }).expect(200);
      const s = (await h.as('viewer').get('/settings')).body;
      expect(s).toMatchObject({ storeName: 'Oficina', accentColor: '#ff0000' });
    });

    it('carteira Asaas e repasse mínimo: só o admin geral altera', async () => {
      expect((await h.as('admin').patch('/settings', { asaasWalletId: 'carteira-do-invasor' }).expect(403)).body.code).toBe('SUPER_ADMIN_ONLY');
      await h.as('admin').patch('/settings', { repasseMinPercent: 0 }).expect(403);
      await h.as('boss').patch('/settings', { asaasWalletId: 'wallet-oficina', repasseMinPercent: 10 }).expect(200);
      // A tela da oficina reenvia o formulário inteiro sem mudar a carteira: passa.
      await h.as('admin').patch('/settings', { storeName: 'Oficina', asaasWalletId: 'wallet-oficina' }).expect(200);
      expect((await h.as('viewer').get('/settings')).body).toMatchObject({ asaasWalletId: 'wallet-oficina', repasseMinPercent: 10 });
    });
  });

  describe('notifications', () => {
    it('editor lê e marca como lida; viewer não vê o aviso de estoque', async () => {
      const pid = (await h.as('editor').post('/products', product({ quantity: 3, minQuantity: 2 }))).body.id;
      await h.as('editor').post('/transactions', { productId: pid, type: 'out', quantity: 1 });
      const [n] = (await h.as('editor').get('/notifications').expect(200)).body;
      await h.as('editor').patch(`/notifications/${n.id}/read`, {}).expect(204);
      const [after] = await h.db.select().from(notifications);
      expect(after.read).toBe(true);
      expect((await h.as('viewer').get('/notifications').expect(200)).body).toHaveLength(0);
      await h.as('viewer').patch(`/notifications/${n.id}/read`, {}).expect(204);
    });
  });

  describe('users', () => {
    it('admin cadastra pelo e-mail; no 1º login a pessoa é reconhecida e já entra aprovada', async () => {
      const res = await h.as('admin').post('/users', { email: 'Novo@X.com', name: 'Novo', role: 'editor' }).expect(201);
      expect(res.body).toMatchObject({ email: 'novo@x.com', role: 'editor', status: 'approved', workspaceId: 'default' });
      // O login (Firebase) traz outro id; o servidor acha a pessoa pelo e-mail verificado.
      const me = (await request(h.app).get('/api/v1/me').set('Authorization', 'Bearer firebase-uid-novo|novo@x.com').expect(200)).body;
      expect(me).toMatchObject({ id: res.body.id, status: 'approved' });
    });

    it('e-mail já cadastrado → 409', async () => {
      await h.as('admin').post('/users', { email: 'editor@x.com', name: 'E', role: 'editor' }).expect(409);
    });

    it('não-admin não lista nem cria', async () => {
      await h.as('editor').get('/users').expect(403);
      await h.as('editor').post('/users', { email: 'a@b.com', name: 'A', role: 'viewer' }).expect(403);
    });

    it('gerente de usuários não-admin não pode promover a admin', async () => {
      await h.db.update(users).set({ permissions: {
        canManageInventory: true, canManageOS: true, canManageUsers: true, canViewReports: true, canPerformTransactions: true,
      } }).where(eq(users.id, 'editor'));
      await h.as('editor').patch('/users/viewer', { role: 'admin' }).expect(403);
      await h.as('editor').patch('/users/admin', { status: 'denied' }).expect(403);
      await h.as('editor').patch('/users/viewer', { role: 'editor' }).expect(200);
    });

    it('gerente de usuários não-admin não aumenta as próprias permissões', async () => {
      const perms = { canManageInventory: true, canManageOS: true, canManageUsers: true, canViewReports: true, canPerformTransactions: true };
      await h.db.update(users).set({ permissions: perms }).where(eq(users.id, 'editor'));
      await h.as('editor').patch('/users/editor', { permissions: { ...perms, canApproveOS: true } }).expect(403);
      await h.as('editor').patch('/users/editor', { profile: 'estoquista' }).expect(403);
      await h.as('editor').patch('/users/editor', { name: 'Novo nome' }).expect(200);
    });

    it('admin negado por outro admin perde o acesso', async () => {
      await h.db.update(users).set({ role: 'admin' }).where(eq(users.id, 'editor'));
      await h.as('admin').patch('/users/editor', { status: 'denied' }).expect(200);
      await h.as('editor').get('/products').expect(403);
      await h.as('editor').patch('/settings', { storeName: 'X' }).expect(403);
    });

    it('mudar cargo aplica permissões padrão; aprovar/negar', async () => {
      const r = await h.as('admin').patch('/users/viewer', { role: 'editor' }).expect(200);
      expect(r.body.permissions.canManageInventory).toBe(true);
      await h.as('admin').patch('/users/pending', { status: 'approved' }).expect(200);
      await h.as('pending').get('/products').expect(200);
    });

    it('admin não remove o próprio admin nem se exclui', async () => {
      await h.as('admin').patch('/users/admin', { role: 'viewer' }).expect(400);
      await h.as('admin').del('/users/admin').expect(400);
    });

    it('excluir tira da oficina e a pessoa não volta para a fila', async () => {
      await h.as('admin').del('/users/viewer').expect(204);
      expect((await h.as('admin').get('/users').expect(200)).body.map((u: { id: string }) => u.id)).not.toContain('viewer');
      // Entrar de novo (ex.: Google) não recria como pendente: fica barrado e fora da fila de aprovação.
      await h.as('viewer').get('/products').expect(403);
      expect((await h.as('boss').get('/signups').expect(200)).body).toHaveLength(0);
      // O admin pode convidar de novo: o bloqueio sai.
      await h.as('admin').post('/users', { email: 'viewer@x.com', name: 'Viewer', role: 'viewer' }).expect(201);
    });
  });

  describe('access requests', () => {
    const req = { name: 'Maria', email: 'maria@oficina.com', workshopName: 'Oficina da Maria' };

    it('público cria; admin geral aprova e o solicitante ganha oficina própria', async () => {
      await request(h.app).post('/api/v1/access-requests').send(req).expect(201);
      const [r] = (await h.as('boss').get('/access-requests?status=pending').expect(200)).body;
      const ok = await h.as('boss').post(`/access-requests/${r.id}/approve`, {}).expect(200);
      expect(ok.body.user).toMatchObject({ email: 'maria@oficina.com', role: 'admin', status: 'approved' });
      expect(ok.body.user.workspaceId).not.toBe('default');
      const [w] = await h.db.select().from(workspaces).where(eq(workspaces.id, ok.body.user.workspaceId));
      expect(w.name).toBe('Oficina da Maria');
      expect((await h.as('boss').get('/access-requests?status=pending')).body).toHaveLength(0);
    });

    it('rejeitar; só o admin geral lista (admin de oficina não)', async () => {
      await request(h.app).post('/api/v1/access-requests').send(req).expect(201);
      await h.as('editor').get('/access-requests').expect(403);
      await h.as('admin').get('/access-requests').expect(403);
      const [r] = (await h.as('boss').get('/access-requests')).body;
      await h.as('boss').post(`/access-requests/${r.id}/reject`).expect(200);
    });

    it('valida e-mail', async () => {
      await request(h.app).post('/api/v1/access-requests').send({ ...req, email: 'x' }).expect(400);
    });
  });

  describe('cadastros aguardando oficina', () => {
    const signupIds = async () =>
      (await h.as('boss').get('/signups').expect(200)).body.map((s: { id: string }) => s.id);

    it('quem se cadastra fica pendente e aparece para o admin geral', async () => {
      await h.as('newbie').get('/me').expect(200);
      await h.as('newbie').get('/products').expect(403);
      expect(await signupIds()).toEqual(['newbie']);
      const [s] = (await h.as('boss').get('/signups')).body;
      expect(s).toMatchObject({ id: 'newbie', name: 'newbie', email: 'newbie@z.com' });
      expect(s.createdAt).toBeTruthy();
    });

    it('só o admin geral vê a fila (dono de oficina não vê dados de quem não é da oficina dele)', async () => {
      await h.as('newbie').get('/me');
      for (const who of ['admin', 'outsider', 'editor', 'viewer', 'newbie'] as const) {
        await h.as(who).get('/signups').expect(403);
      }
    });

    it('dono de oficina não atende cadastros, nem na própria oficina', async () => {
      await h.as('newbie').get('/me');
      await h.as('outsider').post('/signups/newbie/assign', { workspaceId: 'other', role: 'editor' }).expect(403);
      await h.as('outsider').post('/signups/newbie/assign', { workspaceId: 'default', role: 'viewer' }).expect(403);
      await h.as('outsider').post('/signups/newbie/assign', { newWorkspaceName: 'Minha', role: 'admin' }).expect(403);
      expect(await signupIds()).toEqual(['newbie']);
    });

    it('admin geral coloca em qualquer oficina com a função escolhida; a pessoa passa a operar lá', async () => {
      await h.as('newbie').get('/me');
      const res = await h.as('boss').post('/signups/newbie/assign', { workspaceId: 'other', role: 'editor' }).expect(200);
      expect(res.body).toMatchObject({ id: 'newbie', workspaceId: 'other', role: 'editor', status: 'approved', permissions: { canManageInventory: true } });
      const [u] = await h.db.select().from(users).where(eq(users.id, 'newbie'));
      expect(u).toMatchObject({ workspaceId: 'other', role: 'editor', status: 'approved' });
      expect((await h.as('newbie').get('/me')).body.workspace).toMatchObject({ id: 'other' });
      await h.as('newbie').get('/products').expect(200);
      expect(await signupIds()).toEqual([]);
      expect(h.changes).toContain('users');
    });

    it('admin geral cria mecânica nova e a pessoa vira admin dela', async () => {
      await h.as('newbie').get('/me');
      const res = await h.as('boss').post('/signups/newbie/assign', { newWorkspaceName: 'Moto Peças Silva', role: 'viewer' }).expect(200);
      expect(res.body).toMatchObject({ role: 'admin', status: 'approved' });
      const [w] = await h.db.select().from(workspaces).where(eq(workspaces.id, res.body.workspaceId));
      expect(w.name).toBe('Moto Peças Silva');
      expect((await h.as('newbie').get('/settings')).body.storeName).toBe('Moto Peças Silva');
    });

    it('não dá para atender o mesmo cadastro duas vezes nem mexer em quem já tem oficina', async () => {
      await h.as('newbie').get('/me');
      await h.as('boss').post('/signups/newbie/assign', { workspaceId: 'default', role: 'viewer' }).expect(200);
      const again = await h.as('boss').post('/signups/newbie/assign', { workspaceId: 'other', role: 'admin' }).expect(409);
      expect(again.body.code).toBe('ALREADY_ASSIGNED');
      await h.as('boss').post('/signups/editor/assign', { workspaceId: 'other', role: 'viewer' }).expect(409);
    });

    it('valida destino: um dos dois, oficina existente e não a área reservada', async () => {
      await h.as('newbie').get('/me');
      await h.as('boss').post('/signups/newbie/assign', { role: 'viewer' }).expect(400);
      await h.as('boss').post('/signups/newbie/assign', { workspaceId: 'other', newWorkspaceName: 'X', role: 'viewer' }).expect(400);
      await h.as('boss').post('/signups/newbie/assign', { workspaceId: 'nao-existe', role: 'viewer' }).expect(404);
      await h.as('boss').post('/signups/newbie/assign', { workspaceId: UNASSIGNED_WORKSPACE, role: 'viewer' }).expect(404);
    });

    it('recusar: só o admin geral; a pessoa fica negada e sai da fila', async () => {
      await h.as('newbie').get('/me');
      await h.as('newbie2').get('/me');
      await h.as('admin').post('/signups/newbie/reject').expect(403);
      await h.as('boss').post('/signups/newbie/reject').expect(200);
      expect(await signupIds()).toEqual(['newbie2']);
      expect((await h.as('newbie').get('/me')).body.status).toBe('denied');
    });

    it('área reservada não aparece como oficina', async () => {
      await h.as('newbie').get('/me');
      const ids = (await h.as('boss').get('/workspaces')).body.map((w: { id: string }) => w.id);
      expect(ids).not.toContain(UNASSIGNED_WORKSPACE);
      const { body } = await h.as('boss').get('/admin/overview');
      expect(body.workspaces.map((w: { id: string }) => w.id)).not.toContain(UNASSIGNED_WORKSPACE);
      expect(body.totals.users).toBe(5); // admin geral não pertence a nenhuma Base
      await h.as('boss').patch(`/admin/workspaces/${UNASSIGNED_WORKSPACE}`, { name: 'X' }).expect(404);
    });
  });

  describe('isolamento entre oficinas', () => {
    it('outra oficina não vê nem altera produtos, OS, movimentações, categorias e usuários', async () => {
      const p = (await h.as('admin').post('/products', { name: 'Pastilha', quantity: 5, minQuantity: 1 }).expect(201)).body;
      await h.as('admin').post('/categories', { name: 'Freios' }).expect(201);
      const os = (await h.as('admin').post('/service-orders', {
        customerName: 'Ana', scheduledDate: '2026-10-07',
        items: [{ productId: p.id, name: 'Pastilha', quantity: 1, price: 10, total: 10 }],
      }).expect(201)).body;

      for (const path of ['/products', '/categories', '/service-orders', '/transactions', '/notifications']) {
        expect((await h.as('outsider').get(path).expect(200)).body, path).toEqual([]);
      }
      expect((await h.as('outsider').get('/users').expect(200)).body.map((u: { id: string }) => u.id)).toEqual(['outsider']);

      await h.as('outsider').patch(`/products/${p.id}`, { name: 'Hackeado' }).expect(404);
      await h.as('outsider').del(`/products/${p.id}`).expect(204);
      await h.as('outsider').patch(`/service-orders/${os.id}`, { customerName: 'X' }).expect(404);
      await h.as('outsider').del(`/service-orders/${os.id}`).expect(204);
      await h.as('outsider').post('/transactions', { productId: p.id, type: 'out', quantity: 1 }).expect(404);
      await h.as('outsider').patch('/users/editor', { role: 'viewer' }).expect(404);
      await h.as('outsider').del('/users/editor').expect(204);

      const [prod] = await h.db.select().from(products).where(eq(products.id, p.id));
      expect(prod).toMatchObject({ name: 'Pastilha', quantity: 4 });
      expect(await h.db.select().from(serviceOrders)).toHaveLength(1);
      expect(await h.db.select().from(users).where(eq(users.id, 'editor'))).toHaveLength(1);
    });

    it('OS da outra oficina não consegue usar produto alheio', async () => {
      const p = (await h.as('admin').post('/products', { name: 'Vela', quantity: 5, minQuantity: 0 })).body;
      await h.as('outsider').post('/service-orders', {
        customerName: 'Intruso', scheduledDate: '2026-10-07',
        items: [{ productId: p.id, name: 'Vela', quantity: 1, price: 1, total: 1 }],
      }).expect(404);
    });

    it('configurações são por oficina', async () => {
      await h.as('admin').patch('/settings', { storeName: 'Oficina A' }).expect(200);
      expect((await h.as('outsider').get('/settings')).body.storeName).not.toBe('Oficina A');
      const [w] = await h.db.select().from(workspaces).where(eq(workspaces.id, 'default'));
      expect(w.name).toBe('Oficina A');
    });

    it('restaurar backup não sobrescreve produto de outra oficina', async () => {
      const p = (await h.as('admin').post('/products', { name: 'Original', quantity: 1, minQuantity: 0 })).body;
      await h.as('outsider').post('/backups/restore', {
        products: [{ id: p.id, name: 'Sobrescrito', quantity: 0, minQuantity: 0 }], categories: [],
      }).expect(200);
      const [prod] = await h.db.select().from(products).where(eq(products.id, p.id));
      expect(prod).toMatchObject({ name: 'Original', workspaceId: 'default' });
    });

    it('admin geral lista todas as oficinas e opera em qualquer uma', async () => {
      await h.as('outsider').post('/products', { name: 'Da outra', quantity: 1, minQuantity: 0 }).expect(201);
      const all = (await h.as('boss').get('/workspaces').expect(200)).body.map((w: { id: string }) => w.id).sort();
      expect(all).toEqual(['default', 'other']);
      expect((await h.as('admin').get('/workspaces')).body.map((w: { id: string }) => w.id)).toEqual(['default']);

      expect((await h.as('boss').get('/products')).body).toEqual([]);
      const there = (await h.as('boss', 'other').get('/products').expect(200)).body;
      expect(there.map((p: { name: string }) => p.name)).toEqual(['Da outra']);
      const me = (await h.as('boss', 'other').get('/me').expect(200)).body;
      expect(me).toMatchObject({ isSuperAdmin: true, workspace: { id: 'other', name: 'Outra Oficina' } });

      // Admin comum não usa o header para pular de oficina.
      expect((await h.as('outsider', 'default').get('/products')).body.map((p: { name: string }) => p.name)).toEqual(['Da outra']);
    });
  });

  describe('painel do admin geral', () => {
    it('só o admin geral acessa; mostra todas as oficinas com números', async () => {
      await h.as('admin').get('/admin/overview').expect(403);
      await h.as('outsider').get('/admin/overview').expect(403);

      const p = (await h.as('admin').post('/products', { name: 'Pastilha', quantity: 2, minQuantity: 5, price: 10 })).body;
      await h.as('boss').post('/service-orders', {
        customerName: 'Ana', scheduledDate: '2026-10-07', status: 'paid', totalAmount: 150,
        items: [{ productId: p.id, name: 'Pastilha', quantity: 1, price: 10, total: 10 }],
      }).expect(201);

      const { body } = await h.as('boss').get('/admin/overview').expect(200);
      expect(body.totals).toMatchObject({ workspaces: 2, users: 5, products: 1, serviceOrders: 1, revenue: 150 });
      const def = body.workspaces.find((w: { id: string }) => w.id === 'default');
      expect(def).toMatchObject({ productCount: 1, lowStockCount: 1, stockValue: 10, serviceOrderCount: 1, revenue: 150 });
      expect(def.lastActivity).toBeTruthy();
      const other = body.workspaces.find((w: { id: string }) => w.id === 'other');
      expect(other).toMatchObject({ productCount: 0, serviceOrderCount: 0, lastActivity: null });
      expect(other.users.map((u: { email: string }) => u.email)).toEqual(['outsider@y.com']);
    });
  });

  describe('admin geral: renomear e excluir oficina', () => {
    it('renomeia (só admin geral) e sincroniza o nome nas configurações', async () => {
      await h.as('outsider').patch('/admin/workspaces/other', { name: 'X' }).expect(403);
      const res = await h.as('boss').patch('/admin/workspaces/other', { name: 'Oficina Nova' }).expect(200);
      expect(res.body.name).toBe('Oficina Nova');
      expect((await h.as('outsider').get('/settings')).body.storeName).toBe('Oficina Nova');
      await h.as('boss').patch('/admin/workspaces/nao-existe', { name: 'Y' }).expect(404);
    });

    it('exclui com confirmação, apagando dados, usuários e contas de login', async () => {
      await h.as('outsider').post('/products', { name: 'Peça', quantity: 1, minQuantity: 0 }).expect(201);
      await h.as('admin').del('/admin/workspaces/other').send({ confirmName: 'Outra Oficina' }).expect(403);
      const wrong = await h.as('boss').del('/admin/workspaces/other').send({ confirmName: 'outra' }).expect(400);
      expect(wrong.body.code).toBe('CONFIRMATION_MISMATCH');

      await h.as('boss').del('/admin/workspaces/other').send({ confirmName: 'Outra Oficina' }).expect(204);
      expect(await h.db.select().from(workspaces).where(eq(workspaces.id, 'other'))).toHaveLength(0);
      // Membros ficam como removidos (sem oficina, negados) para não voltarem à fila no próximo login.
      const [gone] = await h.db.select().from(users).where(eq(users.id, 'outsider'));
      expect(gone).toMatchObject({ workspaceId: UNASSIGNED_WORKSPACE, status: 'denied' });
      expect(await h.db.select().from(products).where(eq(products.workspaceId, 'other'))).toHaveLength(0);
      // Dados da oficina do admin geral continuam.
      expect(await h.db.select().from(users).where(eq(users.id, 'admin'))).toHaveLength(1);
    });

    it('admin geral sem Base aberta: rotas de dados pedem para escolher uma', async () => {
      const res = await h.anon.get('/api/v1/products').set('Authorization', 'Bearer boss|boss@x.com').expect(409);
      expect(res.body.code).toBe('NO_WORKSPACE');
      await h.anon.get('/api/v1/admin/overview').set('Authorization', 'Bearer boss|boss@x.com').expect(200);
    });
  });

  describe('ai searches', () => {
    it('cada usuário vê só o próprio histórico', async () => {
      await h.as('editor').post('/ai-searches', { query: 'q1', response: 'r1' }).expect(201);
      await h.as('viewer').post('/ai-searches', { query: 'q2', response: 'r2' }).expect(201);
      const mine = (await h.as('editor').get('/ai-searches')).body;
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ query: 'q1', userId: 'editor' });
    });

    it('só exclui o próprio histórico', async () => {
      const mine = (await h.as('editor').post('/ai-searches', { query: 'q', response: 'r' })).body;
      await h.as('viewer').del(`/ai-searches/${mine.id}`).expect(204);
      expect((await h.as('editor').get('/ai-searches')).body).toHaveLength(1);
      await h.as('editor').del(`/ai-searches/${mine.id}`).expect(204);
      expect((await h.as('editor').get('/ai-searches')).body).toHaveLength(0);
    });
  });
});
