import { createApp, bus, env } from '../server/app.js';
import { startPgChangeListener } from '../server/realtime/pgListener.js';
import logger from '../server/utils/logger.js';

// Tempo real entre instâncias: LISTEN no Postgres enquanto a função estiver viva (precisa da conexão
// direta do Neon; a "pooled" não aceita LISTEN). Cada SSE aberto mantém a instância viva.
startPgChangeListener(process.env.DATABASE_URL_UNPOOLED || env.DATABASE_URL, bus, logger);

/** Função da Vercel: todas as rotas /api/* e /auth/* caem aqui (rewrites no vercel.json). */
export default createApp();
