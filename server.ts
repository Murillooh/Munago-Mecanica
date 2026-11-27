import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import logger from "./server/utils/logger.js";
import { createApp, db, bus, env } from "./server/app.js";
import { startPgChangeListener } from "./server/realtime/pgListener.js";
import { runAutoBackupIfDue } from "./server/services/backup.js";

/** Servidor local (npm run dev): API + Vite. Em produção a Vercel serve o site e a API (api/index.ts). */
async function startServer() {
  const app = createApp();
  startPgChangeListener(env.DATABASE_URL, bus, logger);

  // A API (createApp) já terminou com o tratador de erro; o frontend entra depois.
  const web = express();
  web.use(app);
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    web.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    // extensions: /privacidade e /termos servem os .html públicos (link exigido pelo Google OAuth).
    // Arquivos em /assets têm hash no nome: cache de 1 ano é seguro. HTML sempre revalida
    // para que um deploy novo apareça na hora.
    web.use('/assets', express.static(path.join(distPath, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
    web.use(express.static(distPath, {
      extensions: ['html'],
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
      },
    }));
    web.get("*", (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distPath, "index.html"));
    });
  }


  web.listen(env.PORT, "0.0.0.0", () => {
    logger.info(`Server running on http://localhost:${env.PORT}`);
  });

  // Backup automático diário (quando ligado em Configurações). Verifica de hora em hora.
  const backupTick = () => runAutoBackupIfDue(db)
    .then((done) => done && logger.info('Automatic backup created'))
    .catch((err) => logger.error(err, 'Automatic backup failed'));
  backupTick();
  setInterval(backupTick, 60 * 60 * 1000).unref();
}

startServer();
