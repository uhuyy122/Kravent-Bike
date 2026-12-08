import 'dotenv/config';
import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'tsx/esm/api';

register();

const [{ default: dataHandler }, { default: sessionHandler }, { default: staffSessionHandler }] =
  await Promise.all([
    import('./api/data.ts'),
    import('./api/auth/session.ts'),
    import('./api/auth/staff-session.ts'),
  ]);

const app = express();
const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const distDirectory = path.join(projectDirectory, 'dist');
const indexFile = path.join(distDirectory, 'index.html');

if (!existsSync(indexFile)) {
  throw new Error('Folder dist belum tersedia. Jalankan npm run build sebelum menjalankan server.');
}

app.disable('x-powered-by');
app.use(express.json({ limit: '10mb' }));

const useApiHandler = handler => (request, response, next) => {
  Promise.resolve(handler(request, response)).catch(next);
};

app.get('/health', (_request, response) => {
  response.status(200).json({ status: 'ok' });
});

app.all('/api/data', useApiHandler(dataHandler));
app.all('/api/auth/session', useApiHandler(sessionHandler));
app.all('/api/auth/staff-session', useApiHandler(staffSessionHandler));
app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
});

app.use(express.static(distDirectory));
app.get(/.*/, (_request, response) => {
  response.sendFile(indexFile);
});

app.use((error, _request, response, _next) => {
  if (response.headersSent) return;

  if (error?.type === 'entity.too.large') {
    return response.status(413).json({ error: 'Ukuran request terlalu besar.' });
  }
  if (error instanceof SyntaxError && 'body' in error) {
    return response.status(400).json({ error: 'Format JSON request tidak valid.' });
  }

  console.error(
    'Unhandled HTTP server error:',
    error instanceof Error ? error.message : 'Unknown error'
  );
  return response.status(500).json({ error: 'Terjadi kesalahan server.' });
});

const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT dari environment hosting tidak valid.');
}

app.listen(port, '0.0.0.0', () => {
  console.info(`Kravent Bike server berjalan pada port ${port}.`);
});
