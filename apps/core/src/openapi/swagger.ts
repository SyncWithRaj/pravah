import type { INestApplication } from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { createDocument } from './document';

export function setupSwagger(app: INestApplication, prefix: string) {
  if (
    process.env.NODE_ENV !== 'development' ||
    (process.env.SWAGGER_ENABLED ?? 'true') !== 'true'
  )
    return;

  app.use('/api/docs', (_req: Request, res: Response, next: NextFunction) => {
    res.set({
      'Cache-Control': 'no-store',
      // Hash only the two static styles from Nest's Swagger UI template.
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; style-src 'self' 'sha256-/jDKvbQ8cdux+c5epDIqkjHbXDaIY8RucT1PmAe8FG4=' 'sha256-eaPyLWVdqMc60xuz5bTp2yBRgVpQSoUggte1+40ONPU='; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  const jsonDocumentUrl = '/api/docs/openapi.json';
  SwaggerModule.setup('api/docs', app, createDocument(app, prefix), {
    customSiteTitle: 'Pravah · Core API',
    raw: ['json'],
    jsonDocumentUrl,
    swaggerOptions: {
      url: jsonDocumentUrl,
      layout: 'BaseLayout',
      validatorUrl: null,
      persistAuthorization: false,
      queryConfigEnabled: false,
      deepLinking: true,
      filter: true,
      docExpansion: 'list',
      defaultModelsExpandDepth: -1,
      displayRequestDuration: true,
      requestInterceptor: function (request: {
        url: string;
        redirect?: string;
      }) {
        if (new URL(request.url, location.href).origin !== location.origin) {
          throw new Error('Only same-origin API requests are allowed.');
        }
        request.redirect = 'error';
        return request;
      },
    },
  });
}
