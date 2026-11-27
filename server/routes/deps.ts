import type { DB } from '../db/client.js';
import type { ChangeBus } from '../realtime/events.js';
import type { PaymentGateway } from '../services/asaas.js';

export interface ApiDeps {
  db: DB;
  bus: ChangeBus;
  /** Asaas; ausente quando ASAAS_API_KEY não está configurada (cobrança responde 503). */
  payments?: PaymentGateway;
}

export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];

export const newId = () => crypto.randomUUID();
