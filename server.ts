import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { initDatabase } from './server/db.ts';
import { seedDemoWorkspace } from './server/seed.ts';
import { jobEngine } from './server/engine.ts';
import { realtimeBus } from './server/ws.ts';
import { createApiRouter } from './server/routes.ts';

export async function createAppServer(options?: { skipVite?: boolean }) {
  initDatabase();
  seedDemoWorkspace();

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.use('/api', createApiRouter());

  // Structured API 404 fallback
  app.use('/api/*', (_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'API endpoint not found',
      },
    });
  });

  const server = http.createServer(app);
  realtimeBus.attach(server);

  if (!options?.skipVite) {
    const isProd = process.env.NODE_ENV === 'production';
    const distDir = path.resolve(process.cwd(), 'dist');

    if (isProd && fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      const vite = await createViteServer({
        server: { middlewareMode: true, hmr: false },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }
  }

  return { app, server };
}

// Start server when executed directly
const isDirectExecution =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.js'));

if (isDirectExecution) {
  const PORT = Number(process.env.PORT || 3000);
  createAppServer().then(({ server }) => {
    jobEngine.start();
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`FLOWSTATE server listening on http://0.0.0.0:${PORT}`);
    });

    const shutdown = () => {
      jobEngine.stop();
      realtimeBus.close();
      server.close(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  });
}
