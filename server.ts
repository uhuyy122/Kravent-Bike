import 'dotenv/config';
import express, { type ErrorRequestHandler, type Request, type RequestHandler, type Response } from 'express';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dataHandler from './api/data.js';
import sessionHandler from './api/auth/session.js';
import staffSessionHandler from './api/auth/staff-session.js';

type ApiHandler = (request: Request, response: Response) => Promise<unknown>;

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const httpServer = createServer(app);
const isDevelopment = process.argv.includes('--dev');

const routeApiHandler = (handler: ApiHandler): RequestHandler => (request, response, next) => {
  void handler(request, response).catch(next);
};

app.disable('x-powered-by');
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_request, response) => {
  response.status(200).json({ ok: true });
});
app.all('/api/data', routeApiHandler(dataHandler));
app.all('/api/auth/session', routeApiHandler(sessionHandler));
app.all('/api/auth/staff-session', routeApiHandler(staffSessionHandler));
app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
});

if (isDevelopment) {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    appType: 'spa',
    server: {
      middlewareMode: true,
      ws: { server: httpServer },
    },
  });
  app.use(vite.middlewares);
} else {
  const distPath = path.join(projectRoot, 'dist');
  app.use(express.static(distPath));
  app.get('*', (_request, response) => {
    response.sendFile(path.join(distPath, 'index.html'));
  });
}

const handleRequestError: ErrorRequestHandler = (error, _request, response, _next) => {
  console.error('HTTP request failed:', error);
  if (response.headersSent) return;

  const status = typeof error === 'object' && error !== null && 'status' in error &&
      typeof error.status === 'number'
    ? error.status
    : 500;
  response.status(status).json({
    error: status === 400 ? 'Body request JSON tidak valid.' : 'Terjadi kesalahan pada server.',
  });
};
app.use(handleRequestError);

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT server tidak valid.');
}

httpServer.listen(port, process.env.HOST ?? '0.0.0.0', () => {
  console.log(`Kravent Bike server berjalan di port ${port} (${isDevelopment ? 'development' : 'production'}).`);
});
