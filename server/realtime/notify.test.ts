import { describe, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import * as schema from '../db/schema.js';
import { CHANGES_CHANNEL } from './pgListener.js';

describe('triggers de tempo real (0001_realtime_notify, 0009_realtime_scope)', () => {
  it('avisam recurso e oficina, uma vez por comando', async () => {
    const pglite = new PGlite();
    const db = drizzle(pglite, { schema });
    await migrate(db, { migrationsFolder: 'server/db/migrations' });

    const got: string[] = [];
    await pglite.listen(CHANGES_CHANNEL, (payload) => got.push(payload));

    await db.insert(schema.products).values([
      { id: 'p1', workspaceId: 'default', name: 'Pastilha' },
      { id: 'p2', workspaceId: 'default', name: 'Vela' },
    ]);
    await db.insert(schema.serviceOrders).values({ id: 'os1', workspaceId: 'default', customerName: 'Ana', scheduledDate: '2026-10-06', createdBy: 'u1' });
    await new Promise((r) => setTimeout(r, 50));

    expect(got).toEqual(['products:default', 'serviceOrders:default']);
    await pglite.close();
  });
});
