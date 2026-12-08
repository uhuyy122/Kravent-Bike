import { getSession, issueOrRefreshSession } from '../../src/server/session.js';

interface ApiRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface ApiResponse {
  status: (statusCode: number) => ApiResponse;
  json: (body: Record<string, unknown>) => void;
}

const getSafeErrorMessage = (message: string, code?: string) => {
  if (message.startsWith('Konfigurasi database belum lengkap:') ||
    message.startsWith('DB_SSL harus true') ||
    message.startsWith('DB_SSL_CA bukan PEM yang valid')) {
    return message;
  }

  switch (code) {
    case 'ER_ACCESS_DENIED_ERROR':
      return 'TiDB menolak akses. Periksa DB_USER, DB_PASSWORD, dan hak akses pengguna database.';
    case 'ER_BAD_DB_ERROR':
      return 'Database TiDB tidak ditemukan. Periksa DB_NAME.';
    case 'ER_NO_SUCH_TABLE':
      return 'Tabel aplikasi belum tersedia. Jalankan database/tidb_schema.sql pada database TiDB.';
    case 'ENOTFOUND':
      return 'Host TiDB tidak ditemukan. Periksa DB_HOST.';
    case 'ETIMEDOUT':
    case 'ECONNREFUSED':
    case 'EHOSTUNREACH':
    case 'ECONNRESET':
      return 'Server aplikasi tidak dapat menjangkau TiDB. Periksa DB_HOST, DB_PORT, dan IP Access List TiDB Cloud.';
    case 'CERT_HAS_EXPIRED':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return 'Verifikasi TLS TiDB gagal. Pastikan DB_SSL=true dan periksa DB_SSL_CA jika cluster memerlukan sertifikat CA.';
    default:
      return code && /^[A-Z0-9_]+$/.test(code)
        ? `Gagal terhubung ke TiDB (kode ${code}).`
        : 'Gagal terhubung ke TiDB. Periksa konfigurasi dan akses jaringan.';
  }
};

const getBearerToken = (request: ApiRequest): string | undefined => {
  const authorization = request.headers.authorization;
  const value = (Array.isArray(authorization) ? authorization[0] : authorization)
    ?.replace(/^Bearer\s+/i, '');
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
};

export default async function handler(request: ApiRequest, response: ApiResponse) {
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
    console.error('Gagal membuat sesi TiDB:', { code, message });
    return response.status(500).json({
      error: getSafeErrorMessage(message, code),
    });
  }
}
