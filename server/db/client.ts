import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type DB = NodePgDatabase<typeof schema>;

/**
 * Com `sslmode` na URL, o pg passa a mandar no SSL e ignora o objeto `ssl`.
 * Por isso removemos o parâmetro e verificamos o certificado (Neon usa CA pública, a do sistema serve).
 */
export function poolConfig(url: string): pg.PoolConfig {
  const parsed = new URL(url);
  const wantsSsl = ['require', 'verify-ca', 'verify-full'].includes(parsed.searchParams.get('sslmode') ?? '');
  parsed.searchParams.delete('sslmode');
  parsed.searchParams.delete('channel_binding');
  return {
    connectionString: parsed.toString(),
    max: 10,
    ssl: wantsSsl ? { rejectUnauthorized: true } : undefined,
  };
}

export function createDb(url = process.env.DATABASE_URL): DB & { $client: pg.Pool } {
  if (!url) throw new Error('DATABASE_URL não definida');
  const pool = new pg.Pool(poolConfig(url));
  // Conexão ociosa que cai (ex.: ECONNRESET) emite 'error' no pool; sem listener o Node derruba o processo.
  // O pool descarta a conexão e abre outra na próxima query.
  pool.on('error', (err) => console.warn('[db] conexão ociosa caiu:', err.message));
  return drizzle(pool, { schema });
}
