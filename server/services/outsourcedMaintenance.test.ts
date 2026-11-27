import { describe, expect, it } from 'vitest';
import { OUTSOURCED_FLOW, computeIndicators, computeTotals } from './outsourcedMaintenance.js';

describe('manutenção terceirizada', () => {
  it('soma peças e mão de obra e aplica a margem sobre o custo', () => {
    const t = computeTotals([
      { type: 'PECA', quantity: 2, unitValue: 45.5 },
      { type: 'SERVICO', quantity: 1, unitValue: 120 },
    ], 20);
    expect(t).toEqual({ partsValue: 91, laborValue: 120, totalCost: 211, marginPercent: 20, marginValue: 42.2, finalValue: 253.2 });
  });

  it('cancelar não vale para OS concluída', () => {
    expect(OUTSOURCED_FLOW.cancelar.from).not.toContain('CONCLUIDA');
    expect(OUTSOURCED_FLOW.aprovar.perm).toBe('canApproveOS');
  });

  it('indicadores ignoram canceladas e calculam dias e custo parado', () => {
    const d = (day: number) => new Date(Date.UTC(2026, 10, day));
    const i = computeIndicators([
      { status: 'CONCLUIDA', enteredAt: d(1), expectedAt: d(3), leftAt: d(5), totalCost: 100, marginValue: 20, finalValue: 120 },
      { status: 'EM_EXECUCAO', enteredAt: d(8), expectedAt: d(9), leftAt: null, totalCost: 50, marginValue: 10, finalValue: 60 },
      { status: 'CANCELADA', enteredAt: d(1), expectedAt: null, leftAt: null, totalCost: 999, marginValue: 0, finalValue: 999 },
    ], 30, d(10));
    expect(i).toMatchObject({ total: 3, late: 1, totalCost: 150, finalValue: 180, avgDaysToFinish: 4, daysStopped: 6, downtimeCost: 180 });
    expect(i.byStatus.CANCELADA).toBe(1);
  });
});
