import { Readable } from 'node:stream';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppContext } from '../../context.js';
import { currentAuth, requireAuth } from '../../http/middleware.js';
import { errorResponses, jsonResponse, protectedSecurity } from '../../http/schemas.js';
import type { AppEnv } from '../../http/types.js';
import { notFound, tooManyRequests } from '../../util/errors.js';
import { HOUR } from '../../util/time.js';
import { listApks, openApk } from './service.js';

const apkSchema = z
  .object({
    name: z.string().describe('Dateiname, zugleich Pfad zum Herunterladen'),
    version: z.string(),
    flavor: z.enum(['foss', 'fcm']),
    prerelease: z.boolean(),
    size: z.number().describe('Größe in Bytes'),
    sha256: z.string().describe('SHA-256 der Datei (hex)'),
  })
  .openapi('AppUpdate');

/**
 * Update der Android-App vom eigenen Server: Liegen im Update-Ordner (`APP_UPDATE_DIR`, Standard `<DATA_DIR>/app-update`)
 * APKs mit den Namen des Release-Workflows, bietet der Server sie angemeldeten Nutzern an. So bekommen auch Varianten
 * ein Update, die nicht öffentlich am Release hängen (etwa die FCM-App). Die App prüft jede Datei selbst: Prüfsumme,
 * Paketname und Signaturschlüssel müssen zur installierten App passen; der Server kann ihr nichts unterschieben.
 */
export function appUpdateRoutes(ctx: AppContext): OpenAPIHono<AppEnv> {
  const app = new OpenAPIHono<AppEnv>();
  const tags = ['App-Update'];
  const auth = { security: protectedSecurity, middleware: [requireAuth] };

  app.openapi(
    createRoute({
      method: 'get',
      path: '/app/updates',
      tags,
      summary:
        'APKs, die dieser Server für die Android-App bereithält (neueste Version zuerst; leer, wenn der Update-Ordner leer ist)',
      ...auth,
      responses: {
        200: jsonResponse(z.object({ updates: z.array(apkSchema) }), 'Angebotene APKs'),
        ...errorResponses,
      },
    }),
    (c) => c.json({ updates: listApks(ctx.config.appUpdateDir) }, 200),
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/app/updates/{name}',
      tags,
      summary:
        'Eine angebotene APK herunterladen (nur Namen aus der Liste, höchstens 20 Mal pro Stunde und Konto)',
      ...auth,
      request: { params: z.object({ name: z.string().min(1).max(100) }) },
      responses: {
        200: {
          description: 'Die APK',
          content: {
            'application/vnd.android.package-archive': {
              schema: z.string().openapi({ type: 'string', format: 'binary' }),
            },
          },
        },
        ...errorResponses,
      },
    }),
    (c) => {
      const limit = ctx.limiter.hit(`apk:user:${currentAuth(c).user.id}`, 20, HOUR);
      if (limit.limited) throw tooManyRequests(limit.retryAfterSec);
      const opened = openApk(ctx.config.appUpdateDir, c.req.valid('param').name);
      if (!opened) throw notFound('Dieses Update gibt es auf dem Server nicht');
      return new Response(Readable.toWeb(opened.stream as Readable) as ReadableStream, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Length': String(opened.apk.size),
          'Content-Disposition': `attachment; filename="${opened.apk.name}"`,
          'Cache-Control': 'private, no-store',
        },
      }) as never;
    },
  );

  return app;
}
