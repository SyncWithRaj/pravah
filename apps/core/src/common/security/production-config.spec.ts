import { validateConfig } from './production-config';

describe('production configuration', () => {
  it('rejects missing credentials and template values only in production', () => {
    expect(validateConfig({ NODE_ENV: 'development' })).toBeDefined();
    expect(() => validateConfig({ NODE_ENV: 'production' })).toThrow(
      'REDIS_PASSWORD',
    );
    const settings = Object.fromEntries(
      [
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
      ].map((key) => [key, 'configured-' + key]),
    );
    settings.NODE_ENV = 'production';
    expect(validateConfig(settings)).toBe(settings);
    expect(() =>
      validateConfig({ ...settings, MINIO_SECRET_KEY: 'minio_password' }),
    ).toThrow('MINIO_SECRET_KEY');
  });
});
