import { describe, it, expect, beforeEach } from 'vitest';
import { createHarness } from '../test/apiHarness.js';

type H = Awaited<ReturnType<typeof createHarness>>;

describe('manutenção terceirizada (/manutencao)', () => {
  let h: H;
  beforeEach(async () => { h = await createHarness(); });

  it('fluxo completo: oficina, tabela, peça, OS com margem, aprovação e indicadores', async () => {
    const w = (await h.as('admin').post('/manutencao/oficinas', { name: 'Moto Center', cnpj: '12.345.678/0001-90' }).expect(201)).body;
    expect(w.cnpj).toBe('12345678000190');
    await h.as('admin').post('/manutencao/oficinas', { name: 'Outra', cnpj: '12345678000190' }).expect(409);

    const s = (await h.as('admin').post(`/manutencao/oficinas/${w.id}/servicos`, { description: 'Troca de óleo', laborValue: 50, leadTimeDays: 1 }).expect(201)).body;
    const p = (await h.as('admin').post('/manutencao/pecas', { code: 'OLEO-1', description: 'Óleo 10W30', negotiatedValue: 30 }).expect(201)).body;

    // Valores vêm do cadastro, não do que o cliente manda; margem padrão de 20%.
    const os = (await h.as('admin').post('/manutencao/os', {
      plate: 'abc1d23', workshopId: w.id,
      items: [{ type: 'PECA', partId: p.id, quantity: 2, unitValue: 1 }, { type: 'SERVICO', servicePriceId: s.id, quantity: 1 }],
    }).expect(201)).body;
    expect(os).toMatchObject({ plate: 'ABC1D23', status: 'ORCAMENTO', partsValue: 60, laborValue: 50, totalCost: 110, marginValue: 22, finalValue: 132 });
    expect(os.items).toHaveLength(2);

    await h.as('admin').post(`/manutencao/os/${os.id}/aprovar`, {}).expect(409);
    await h.as('admin').post(`/manutencao/os/${os.id}/enviar-aprovacao`, {}).expect(200);
    await h.as('admin').put(`/manutencao/os/${os.id}`, { plate: 'ABC1D23', workshopId: w.id }).expect(409);
    await h.as('viewer').post(`/manutencao/os/${os.id}/aprovar`, {}).expect(403);
    const approved = (await h.as('admin').post(`/manutencao/os/${os.id}/aprovar`, {}).expect(200)).body;
    expect(approved).toMatchObject({ status: 'APROVADA', approvedById: 'admin' });
    await h.as('admin').post(`/manutencao/os/${os.id}/iniciar`, {}).expect(200);
    const done = (await h.as('admin').post(`/manutencao/os/${os.id}/concluir`, {}).expect(200)).body;
    expect(done.status).toBe('CONCLUIDA');
    expect(done.leftAt).toBeTruthy();
    await h.as('admin').post(`/manutencao/os/${os.id}/cancelar`, {}).expect(409);

    expect((await h.as('admin').get('/manutencao/os?status=CONCLUIDA').expect(200)).body).toHaveLength(1);
    const ind = (await h.as('admin').get('/manutencao/indicadores').expect(200)).body;
    expect(ind).toMatchObject({ total: 1, finalValue: 132, marginValue: 22 });
  });

  it('isola por Base e só admin muda a configuração', async () => {
    const w = (await h.as('admin').post('/manutencao/oficinas', { name: 'Moto Center', cnpj: '12345678000190' }).expect(201)).body;
    await h.as('outsider').get(`/manutencao/oficinas/${w.id}`).expect(404);
    expect((await h.as('outsider').get('/manutencao/oficinas').expect(200)).body).toHaveLength(0);

    await h.as('editor').put('/manutencao/configuracao', { defaultMarginPercent: 30, netDailyRentalValue: 80 }).expect(403);
    await h.as('admin').put('/manutencao/configuracao', { defaultMarginPercent: 30, netDailyRentalValue: 80 }).expect(200);
    const os = (await h.as('admin').post('/manutencao/os', {
      plate: 'XYZ9A99', workshopId: w.id, items: [{ type: 'SERVICO', description: 'Avulso', quantity: 1, unitValue: 100 }],
    }).expect(201)).body;
    expect(os).toMatchObject({ marginPercent: 30, finalValue: 130 });
    await h.as('admin').post(`/manutencao/os/${os.id}/reprovar`, {}).expect(409);
  });
});
