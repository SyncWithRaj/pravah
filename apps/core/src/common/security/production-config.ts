// Each service is built from its own source tree and can run independently.
export function validateConfig(env: Record<string, unknown>) {
  if (env.NODE_ENV !== 'production') return env;
  for (const key of [
    'REDIS_PASSWORD',
    'MINIO_ACCESS_KEY',
    'MINIO_SECRET_KEY',
    'INTERNAL_SERVICE_SECRET',
    'EDGE_URL_SIGNING_SECRET',
    'KAFKA_SASL_USERNAME',
    'KAFKA_SASL_PASSWORD',
    'DATABASE_URL',
    'JWT_SECRET',
    'JWT_REFRESH_SECRET',
  ]) {
    const value = env[key];
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      /^(replace_with_|change_me_|minio_password$|postgres_password$)/i.test(
        value,
      ) ||
      (key === 'DATABASE_URL' && value.includes(':postgres_password@'))
    ) {
      throw new Error('Missing or development-only production setting: ' + key);
    }
  }
  if (env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
    throw new Error('Access and refresh secrets must be distinct');
  }
  return env;
}
