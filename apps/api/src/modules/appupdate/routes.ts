import { Readable } from 'node:stream';
import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import type { AppContext } from '../../context.js';
import { currentAuth, requireAuth } from '../../http/middleware.js';
import { errorResponses, jsonResponse, protectedSecurity } from '../../http/schemas.js';
import type { AppEnv } from '../../http/types.js';
import { clientIp } from '../../security/client-ip.js';
import { safeEqual } from '../../security/tokens.js';
import { AppError, notFound, tooManyRequests, unauthorized } from '../../util/errors.js';
import { HOUR } from '../../util/time.js';
import { announceApk, listApks, openApk, saveApk } from './service.js';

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

  /**
   * Hochladen durch die Release-Pipeline (nicht durch Nutzer): Der Server nimmt eine APK an, wenn die Anfrage das
   * Token `APP_UPDATE_TOKEN` trägt. Ohne dieses Token in der Konfiguration gibt es die Route nicht. Die Route steht
   * absichtlich nicht in der OpenAPI-Beschreibung (kein Teil der App-Schnittstelle), sie ist im README beschrieben.
   */
  app.put('/app/updates/:name', async (c) => {
    const token = ctx.config.appUpdateToken;
    if (!token) throw notFound();
    const limit = ctx.limiter.hit(`apk-upload:ip:${clientIp(c, ctx.config)}`, 30, HOUR);
    if (limit.limited) throw tooManyRequests(limit.retryAfterSec);
    const given = /^Bearer\s+(\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1];
    if (!given || !safeEqual(given, token)) throw unauthorized();

    const max = ctx.config.appUpdateMaxBytes;
    const declared = Number(c.req.header('content-length'));
    if (Number.isFinite(declared) && declared > max) {
      throw new AppError(413, 'payload_too_large', 'Anfrage zu groß');
    }
    const body = c.req.raw.body;
    if (!body) throw new AppError(400, 'empty_body', 'Die Datei fehlt');
    const apk = await saveApk(ctx.config.appUpdateDir, c.req.param('name'), body, {
      maxBytes: max,
      keep: ctx.config.appUpdateKeep,
      sha256: c.req.header('x-checksum-sha256') || undefined,
    });
    // Die Pipeline schickt die Kopfzeile bei der letzten Datei eines Laufs mit ("alles ist oben"), dann geht die Mitteilung
    // an die Nutzer. Nur die neueste Version wird angekündigt: Ein erneuter Upload einer alten ändert nichts.
    const newest = listApks(ctx.config.appUpdateDir)[0];
    const announced =
      c.req.header('x-update-announce') === '1' && newest?.version === apk.version
        ? announceApk(ctx, apk)
        : 0;
    ctx.log.info('app_update_uploaded', { name: apk.name, size: apk.size, announced });
    return c.json({ apk, announced }, 201);
  });

  return app;
}
