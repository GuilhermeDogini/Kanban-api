import 'dotenv/config';

/** Configuração lida uma vez na subida. Falta de variável obrigatória derruba o processo com mensagem clara. */
export interface StorageConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface AppConfig {
  port: number;
  databaseUrl: string;
  /** Origens do front autorizadas a chamar a API com cookie. */
  webOrigins: string[];
  /** Endereço do front, para montar links de ativação. */
  appUrl: string;
  cookieSecure: boolean;
  cookieDomain: string | undefined;
  sessionDays: number;
  activationHours: number;
  /** Cadastro aberto (REGISTRATION=open) ou só por convite (closed). */
  registrationOpen: boolean;
  isProduction: boolean;
  /**
   * Bucket S3 (Railway). Null em desenvolvimento sem credencial: o resto da
   * API sobe; enviar anexo responde que o armazenamento não está configurado.
   */
  storage: StorageConfig | null;
}

function required(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`variável de ambiente ${name} não definida (veja apps/api/.env.example)`);
  return v;
}

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} deve ser um inteiro positivo (recebido "${raw}")`);
  return n;
}

function loadStorage(isProduction: boolean): StorageConfig | null {
  const endpoint = process.env.S3_ENDPOINT?.trim() ?? '';
  const bucket = process.env.S3_BUCKET?.trim() ?? '';
  const region = process.env.S3_REGION?.trim() || 'auto';
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim() ?? '';
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim() ?? '';
  const present = [endpoint, bucket, accessKeyId, secretAccessKey].filter(Boolean);
  if (!present.length) {
    if (isProduction) {
      throw new Error('em produção defina S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID e S3_SECRET_ACCESS_KEY');
    }
    return null;
  }
  if (present.length !== 4) {
    throw new Error('S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID e S3_SECRET_ACCESS_KEY precisam vir juntos');
  }
  return { endpoint, bucket, region, accessKeyId, secretAccessKey };
}

function loadConfig(): AppConfig {
  const webOrigins = (process.env.WEB_ORIGINS ?? 'http://localhost:5180')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const isProduction = process.env.NODE_ENV === 'production';
  const registration = (process.env.REGISTRATION?.trim() || 'open').toLowerCase();
  if (registration !== 'open' && registration !== 'closed') {
    throw new Error(`REGISTRATION deve ser "open" ou "closed" (recebido "${registration}")`);
  }
  return {
    port: positiveInt('PORT', 3737),
    databaseUrl: required('DATABASE_URL'),
    webOrigins,
    appUrl: (process.env.APP_URL?.trim() || webOrigins[0] || 'http://localhost:5180').replace(/\/+$/, ''),
    cookieSecure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : isProduction,
    cookieDomain: process.env.COOKIE_DOMAIN?.trim() || undefined,
    sessionDays: positiveInt('SESSION_DAYS', 30),
    activationHours: positiveInt('ACTIVATION_HOURS', 72),
    registrationOpen: registration === 'open',
    isProduction,
    storage: loadStorage(isProduction),
  };
}

export const config: AppConfig = loadConfig();
