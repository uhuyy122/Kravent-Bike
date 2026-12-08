import process from 'node:process';
import { readFileSync } from 'node:fs';
import { createPool, type Pool } from 'mysql2/promise';

let pool: Pool | undefined;

export const getTiDBPool = () => {
  if (pool) return pool;

  const host = process.env.DB_HOST?.trim() || process.env.TIDB_HOST?.trim();
  const user = process.env.DB_USER?.trim() || process.env.TIDB_USER?.trim();
  const password = process.env.DB_PASSWORD?.trim() || process.env.TIDB_PASSWORD?.trim();
  const database = process.env.DB_NAME?.trim() || process.env.TIDB_DATABASE?.trim();
  const missingSettings = Object.entries({
    DB_HOST: host,
    DB_USER: user,
    DB_PASSWORD: password,
    DB_NAME: database,
  })
    .filter(([name, value]) => {
      const configuredValue = value?.trim();
      const placeholder = `YOUR_${name}`;
      return !configuredValue ||
        configuredValue === placeholder ||
        configuredValue === `"${placeholder}"` ||
        configuredValue === `'${placeholder}'`;
    })
    .map(([name]) => name);
  if (missingSettings.length > 0) {
    throw new Error(`Konfigurasi database belum lengkap: ${missingSettings.join(', ')}.`);
  }

  const defaultPort = process.env.TIDB_HOST && !process.env.DB_HOST ? '4000' : '3306';
  const port = Number(process.env.DB_PORT || process.env.TIDB_PORT || defaultPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT tidak valid.');
  }

  const sslSetting = (process.env.DB_SSL || 'true').trim().toLowerCase();
  if (sslSetting !== 'true' && sslSetting !== '1') {
    throw new Error('DB_SSL harus true karena koneksi TiDB Cloud wajib menggunakan TLS.');
  }

  const caSetting = (process.env.DB_SSL_CA || process.env.TIDB_SSL_CA)?.replace(/\\n/g, '\n');
  let ca: string | undefined;
  if (caSetting) {
    if (caSetting.trimStart().startsWith('-----BEGIN CERTIFICATE-----')) {
      ca = caSetting;
    } else {
      try {
        ca = readFileSync(caSetting, 'utf8');
      } catch {
        throw new Error(
          'DB_SSL_CA bukan PEM yang valid dan file sertifikat tidak dapat dibaca.'
        );
      }
    }
  }

  pool = createPool({
    host,
    port,
    user,
    password,
    database,
    ssl: {
      rejectUnauthorized: true,
      ...(ca ? { ca } : {}),
    },
    connectionLimit: 5,
    connectTimeout: 10000,
    dateStrings: true,
    decimalNumbers: true,
    timezone: 'Z',
  });

  return pool;
};
