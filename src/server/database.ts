import process from 'node:process';
import { readFileSync } from 'node:fs';
import { createPool, type Pool } from 'mysql2/promise';

let pool: Pool | undefined;

export const getDatabasePool = () => {
  if (pool) return pool;

  const { DB_HOST, DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  const missingSettings = Object.entries({
    DB_HOST,
    DB_USER,
    DB_PASSWORD,
    DB_NAME,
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

  const port = Number(process.env.DB_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT tidak valid.');
  }

  const sslSetting = process.env.DB_SSL?.trim().toLowerCase();
  if (sslSetting && !['true', 'false', '1', '0', 'required', 'disabled'].includes(sslSetting)) {
    throw new Error('DB_SSL harus bernilai true, false, 1, 0, required, atau disabled.');
  }

  const caSetting = process.env.DB_SSL_CA?.replace(/\\n/g, '\n');
  let ca: string | undefined;
  if (caSetting) {
    if (caSetting.trimStart().startsWith('-----BEGIN CERTIFICATE-----')) {
      ca = caSetting;
    } else {
      try {
        ca = readFileSync(caSetting, 'utf8');
      } catch {
        throw new Error('DB_SSL_CA bukan PEM yang valid dan file sertifikat tidak dapat dibaca oleh server.');
      }
    }
  }

  const sslEnabled = sslSetting === 'true' || sslSetting === '1' || sslSetting === 'required' || Boolean(ca);
  pool = createPool({
    host: DB_HOST,
    port,
    user: DB_USER,
    password: DB_PASSWORD,
    database: DB_NAME,
    ...(sslEnabled ? { ssl: { rejectUnauthorized: true, ...(ca ? { ca } : {}) } } : {}),
    connectionLimit: 5,
    dateStrings: true,
    decimalNumbers: true,
    timezone: 'Z',
  });

  return pool;
};
