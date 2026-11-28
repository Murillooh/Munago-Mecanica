import { describe, expect, it } from 'vitest';
import { DEFAULT_ITEM_MINUTES, MAX_ESTIMATE_MINUTES, estimateMinutes, serviceKey } from './motoFlow';

const at = (min: number) => new Date(Date.UTC(2026, 10, 1, 8, min));
const done = (descriptions: string[], minutes: number) => ({
  items: descriptions.map((description) => ({ code: '', description })), startedAt: at(0), finishedAt: at(minutes),
});

describe('prazo automático da OS de moto', () => {
  it('mesmo serviço escrito diferente é o mesmo', () => {
    expect(serviceKey({ code: '', description: '  Troca de ÓLEO ' })).toBe(serviceKey({ code: '', description: 'troca de oleo' }));
    expect(serviceKey({ code: 'PAST-1', description: 'qualquer' })).toBe('past-1');
  });

  it('aprende a média de cada serviço e soma; serviço novo usa o padrão', () => {
    const history = [done(['Troca de óleo'], 20), done(['troca de oleo'], 30), done(['Pastilha', 'Troca de óleo'], 40)];
    // óleo: 20, 30, 20 → média 23,3; pastilha: 20
    expect(estimateMinutes([{ code: '', description: 'TROCA DE ÓLEO' }], history)).toEqual({ minutes: 25, known: 1, total: 1 });
    expect(estimateMinutes([{ code: '', description: 'Pastilha' }, { code: '', description: 'Corrente' }], history))
      .toEqual({ minutes: 20 + DEFAULT_ITEM_MINUTES, known: 1, total: 2 });
  });

  it('sem histórico usa o padrão; respeita o máximo e ignora tempos absurdos', () => {
    expect(estimateMinutes([{ code: '', description: 'X' }], [])).toEqual({ minutes: DEFAULT_ITEM_MINUTES, known: 0, total: 1 });
    expect(estimateMinutes([{ code: '', description: 'X' }], [done(['X'], 20 * 60)]).known).toBe(0);
    const many = ['a', 'b', 'c', 'd', 'e'].map((description) => ({ code: '', description }));
    expect(estimateMinutes(many, []).minutes).toBe(MAX_ESTIMATE_MINUTES);
  });
});
