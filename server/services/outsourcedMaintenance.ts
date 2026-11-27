import type { Permissions } from '../db/schema.js';

/** Regras da manutenção terceirizada: fluxo da OS, totais com margem e indicadores. */

export type OutsourcedStatus =
  | 'ORCAMENTO' | 'AGUARDANDO_APROVACAO' | 'APROVADA' | 'EM_EXECUCAO' | 'CONCLUIDA' | 'REPROVADA' | 'CANCELADA';

export type OutsourcedAction = 'enviar-aprovacao' | 'aprovar' | 'reprovar' | 'iniciar' | 'concluir' | 'cancelar';

/** De qual status cada ação parte, para qual vai e quem pode fazer. */
export const OUTSOURCED_FLOW: Record<OutsourcedAction, { from: OutsourcedStatus[]; to: OutsourcedStatus; perm: keyof Permissions }> = {
  'enviar-aprovacao': { from: ['ORCAMENTO'], to: 'AGUARDANDO_APROVACAO', perm: 'canManageOS' },
  aprovar: { from: ['AGUARDANDO_APROVACAO'], to: 'APROVADA', perm: 'canApproveOS' },
  reprovar: { from: ['AGUARDANDO_APROVACAO'], to: 'REPROVADA', perm: 'canApproveOS' },
  iniciar: { from: ['APROVADA'], to: 'EM_EXECUCAO', perm: 'canManageOS' },
  concluir: { from: ['EM_EXECUCAO'], to: 'CONCLUIDA', perm: 'canManageOS' },
  cancelar: { from: ['ORCAMENTO', 'AGUARDANDO_APROVACAO', 'APROVADA', 'EM_EXECUCAO'], to: 'CANCELADA', perm: 'canManageOS' },
};

export interface ItemInput { type: 'PECA' | 'SERVICO'; quantity: number; unitValue: number }

const round2 = (n: number) => Math.round(n * 100) / 100;
export const itemTotal = (it: ItemInput) => round2(it.quantity * it.unitValue);

/** Peças + mão de obra = custo; margem sobre o custo; valor final = custo + margem. */
export function computeTotals(items: ItemInput[], marginPercent: number) {
  const sum = (type: ItemInput['type']) => round2(items.filter((i) => i.type === type).reduce((s, i) => s + itemTotal(i), 0));
  const partsValue = sum('PECA');
  const laborValue = sum('SERVICO');
  const totalCost = round2(partsValue + laborValue);
  const marginValue = round2(totalCost * marginPercent / 100);
  return { partsValue, laborValue, totalCost, marginPercent, marginValue, finalValue: round2(totalCost + marginValue) };
}

interface OrderForStats {
  status: OutsourcedStatus;
  enteredAt: Date;
  expectedAt: Date | null;
  leftAt: Date | null;
  totalCost: number;
  marginValue: number;
  finalValue: number;
}

const DAY_MS = 86_400_000;

/**
 * Indicadores do período. Dias parados contam da entrada até a saída (ou até agora, se ainda na oficina);
 * custo de moto parada = dias parados × diária líquida da locação.
 */
export function computeIndicators(orders: OrderForStats[], netDailyRentalValue: number, now = new Date()) {
  const live = orders.filter((o) => o.status !== 'CANCELADA' && o.status !== 'REPROVADA');
  const done = orders.filter((o) => o.status === 'CONCLUIDA' && o.leftAt);
  const byStatus = Object.fromEntries(Object.keys(OUTSOURCED_STATUS_LABEL).map((s) => [s, orders.filter((o) => o.status === s).length]));
  const daysStopped = live.reduce((s, o) => s + Math.max(0, ((o.leftAt ?? now).getTime() - o.enteredAt.getTime()) / DAY_MS), 0);
  const sumOf = (k: 'totalCost' | 'marginValue' | 'finalValue') => round2(live.reduce((s, o) => s + o[k], 0));
  return {
    total: orders.length,
    byStatus,
    late: live.filter((o) => !o.leftAt && o.expectedAt && o.expectedAt < now).length,
    totalCost: sumOf('totalCost'),
    marginValue: sumOf('marginValue'),
    finalValue: sumOf('finalValue'),
    avgDaysToFinish: done.length
      ? round2(done.reduce((s, o) => s + (o.leftAt!.getTime() - o.enteredAt.getTime()) / DAY_MS, 0) / done.length)
      : 0,
    daysStopped: round2(daysStopped),
    downtimeCost: round2(daysStopped * netDailyRentalValue),
  };
}

export const OUTSOURCED_STATUS_LABEL: Record<OutsourcedStatus, string> = {
  ORCAMENTO: 'Orçamento',
  AGUARDANDO_APROVACAO: 'Aguardando aprovação',
  APROVADA: 'Aprovada',
  EM_EXECUCAO: 'Em execução',
  CONCLUIDA: 'Concluída',
  REPROVADA: 'Reprovada',
  CANCELADA: 'Cancelada',
};
