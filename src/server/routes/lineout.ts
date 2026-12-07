/**
 * Line-out: a page a sound desk opens to feed one language's translated audio
 * into the mixer. It joins like a listener (subscribe only) but is its own kind
 * of consumer: it keeps its language translating with nobody listening, is not
 * counted against the listener limit, and is opened only from the team's link.
 *
 *   GET  /api/team/line-out            (team)   the link and QR code per event language
 *   POST /api/team/line-out/reset      (owner)  new links; the old ones stop working
 *   POST /api/churches/:slug/line-out  (link)   join: LiveKit token + realtime path
 */
import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { badRequest, forbidden, notFound } from '../errors.ts';
import { parseBody } from '../validate.ts';
import { requireAuth, requireOwner } from '../auth/guard.ts';
import { mintToken, requireLiveKit, trackName } from '../live/livekit.ts';
import { newDeviceCode } from '../ids.ts';
import { nativeName } from '../../i18n/resolve.ts';

const joinBody = z.object({
  language: z.string().regex(/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/),
  key: z.string().min(1).max(64),
  deviceCode: z
    .string()
    .regex(/^[0-9A-Za-z]{4,12}$/)
    .optional(),
});

export function registerLineOutRoutes(app: FastifyInstance, ctx: AppContext): void {
  const links = async (churchId: string): Promise<{ outputs: { code: string; name: string; url: string; address: string; svg: string }[] }> => {
    const church = ctx.churches.getById(churchId);
    if (!church) throw notFound('No church.');
    const key = ctx.churchSettings.lineOutKey(churchId);
    const outputs = await Promise.all(
      ctx.churchLanguages.list(churchId).map(async (l) => {
        const url = `${ctx.config.publicBaseUrl}/${church.slug}/line-out/${l.code}?k=${key}`;
        const svg = await QRCode.toString(url, { type: 'svg', errorCorrectionLevel: 'M', margin: 2, color: { dark: '#15193a', light: '#ffffff' } });
        return { code: l.code, name: l.nativeName ?? nativeName(l.code), url, address: url.replace(/^https?:\/\//, ''), svg };
      }),
    );
    return { outputs };
  };

  app.get('/api/team/line-out', async (request, reply) => {
    const { account } = requireAuth(ctx, request);
    return reply.send(await links(account.churchId));
  });

  app.post('/api/team/line-out/reset', async (request, reply) => {
    const { account } = requireOwner(ctx, request);
    ctx.churchSettings.resetLineOutKey(account.churchId);
    return reply.send(await links(account.churchId));
  });

  app.post('/api/churches/:slug/line-out', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    const slug = (request.params as { slug: string }).slug;
    const church = ctx.churches.getBySlug(slug);
    if (!church) throw notFound('No church at this address.');
    const body = parseBody(joinBody, request.body);
    if (!ctx.churchSettings.isLineOutKey(church.id, body.key)) throw forbidden('This line-out link is no longer valid.');
    if (!ctx.churchLanguages.list(church.id).some((l) => l.code === body.language)) throw badRequest('This language is not one of the event languages.', { language: 'not an event language' });
    const livekit = requireLiveKit(ctx.config.livekit);
    const deviceCode = body.deviceCode ?? newDeviceCode();
    // Subscribe only, exactly like a listener; the room tells them apart by the app's own channel.
    const minted = await mintToken(livekit, { churchId: church.id, identity: `out-${deviceCode}`, role: 'listener' });
    const q = encodeURIComponent;
    return reply.send({
      church: { slug: church.slug, name: church.name },
      deviceCode,
      language: body.language,
      livekit: { url: minted.url, token: minted.token, room: minted.room, track: trackName(body.language) },
      realtimePath: `/api/live/ws?church=${q(church.slug)}&role=line-out&language=${q(body.language)}&device=${q(deviceCode)}&key=${q(body.key)}`,
    });
  });
}
