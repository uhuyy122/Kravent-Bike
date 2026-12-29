import type { Request, Response } from 'express';
import { getSession, issueOrRefreshSession } from '../../src/server/session.js';

const getSafeErrorMessage = (message: string, code?: string) => {
  if (message.startsWith('Konfigurasi database belum lengkap:')) {
    return 'Database belum dikonfigurasi. Isi DB_HOST, DB_USER, DB_PASSWORD, dan DB_NAME di .env lokal atau pengaturan environment hosting.';
  }
  if (message.startsWith('DB_SSL_CA bukan PEM yang valid')) {
    return message;
  }

  switch (code) {
    case 'ER_ACCESS_DENIED_ERROR':
      return 'Database menolak akses. Periksa DB_USER, DB_PASSWORD, dan hak akses pengguna database.';
    case 'ER_BAD_DB_ERROR':
      return 'Database tidak ditemukan. Periksa DB_NAME.';
    case 'ER_NO_SUCH_TABLE':
      return 'Tabel aplikasi belum tersedia. Jalankan database/rumahweb_mysql_schema.sql melalui phpMyAdmin.';
    case 'ENOTFOUND':
      return 'Host database tidak ditemukan. Periksa DB_HOST.';
    case 'ETIMEDOUT':
    case 'ECONNREFUSED':
    case 'EHOSTUNREACH':
    case 'ECONNRESET':
      return 'Server tidak dapat menjangkau database. Periksa DB_HOST dan DB_PORT.';
    case 'CERT_HAS_EXPIRED':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return 'Verifikasi TLS database gagal. Periksa konfigurasi DB_SSL dan DB_SSL_CA.';
    default:
      return code && /^[A-Z0-9_]+$/.test(code)
        ? `Gagal terhubung ke database (kode ${code}).`
        : 'Gagal terhubung ke database. Periksa konfigurasi dan akses jaringan.';
  }
};

const getBearerToken = (request: Request): string | undefined => {
  const authorization = request.headers.authorization;
  const value = (Array.isArray(authorization) ? authorization[0] : authorization)
    ?.replace(/^Bearer\s+/i, '');
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
};

export default async function handler(request: Request, response: Response) {
  if (request.method !== 'POST') {
    return response.status(405).json({ error: 'Metode request tidak didukung.' });
  }

  try {
    const currentToken = getBearerToken(request);
    const currentSession = currentToken ? await getSession(currentToken) : null;
    const session = await issueOrRefreshSession(currentSession?.uid ?? null, currentToken);
    return response.status(200).json({
      ...session,
      role: currentSession?.role ?? 'customer',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = error && typeof error === 'object' && 'code' in error
      ? String(error.code)
      : undefined;
    console.error('Gagal membuat sesi database:', { code, message });
    return response.status(500).json({
      error: getSafeErrorMessage(message, code),
    });
  }
}
