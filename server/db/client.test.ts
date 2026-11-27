import { describe, it, expect } from 'vitest';
import { poolConfig } from './client.js';

describe('poolConfig', () => {
  it('remove sslmode/channel_binding da URL e verifica o certificado (CA do sistema)', () => {
    const cfg = poolConfig('postgresql://u:p@ep-x.sa-east-1.aws.neon.tech/db?sslmode=require&channel_binding=require');
    expect(cfg.connectionString).not.toMatch(/sslmode|channel_binding/);
    expect(cfg.ssl).toEqual({ rejectUnauthorized: true });
  });

  it('sem sslmode não usa SSL (banco local)', () => {
    expect(poolConfig('postgres://u:p@localhost:5432/db').ssl).toBeUndefined();
  });
});
