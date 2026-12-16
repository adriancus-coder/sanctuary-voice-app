/**
 * The church's glossary under /api/team/glossary (audit H8). Any signed-in
 * team member may view and edit it: keeping the terms right is the work of
 * whoever knows the languages, not only of the owner.
 *
 * An edit is used by the next text translation at once (notices, "Alt mesaj",
 * songs); a running live language picks it up when its engine session next
 * opens (Start, "Repară întârzierea", or a language starting again).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { parseBody } from '../validate.ts';
import { requireAuth, requireTeam } from '../auth/guard.ts';
import { glossaryLanguage, liveInstruction, normalise, MAX_FORM_LENGTH, MAX_NOTE_LENGTH } from '../glossary/glossary.ts';
import { STARTER_GLOSSARY } from '../glossary/starter.ts';
import { nativeName } from '../../i18n/resolve.ts';

const entryBody = z.object({
  forms: z.record(z.string().regex(/^[a-z]{2,3}(-[a-z]{2,4})?$/i), z.string().max(MAX_FORM_LENGTH)),
  note: z.string().max(MAX_NOTE_LENGTH).nullable().optional(),
});

export function registerGlossaryRoutes(app: FastifyInstance, ctx: AppContext): void {
  /** The entries, the glossary columns (the church's languages) and how many starter terms are not in it yet. */
  const view = (churchId: string) => {
    const entries = ctx.glossary.list(churchId);
    // One column per language: the speaker languages (Romanian when the church set none, as the
    // starter set is), the church's event languages, and any other language a term is written in.
    const speakers = ctx.churchSettings.get(churchId).speakerLanguages;
    const codes = [
      ...new Set([...(speakers.length > 0 ? speakers : ['ro']), ...ctx.churchLanguages.list(churchId).map((l) => l.code), ...entries.flatMap((e) => Object.keys(e.forms))].map(glossaryLanguage)),
    ];
    const languages = codes.map((code) => ({ code, name: nativeName(code) }));
    const known = new Set(entries.flatMap((e) => Object.entries(e.forms).map(([lang, form]) => `${lang}:${normalise(form)}`)));
    const starterMissing = STARTER_GLOSSARY.filter((s) => !Object.entries(s.forms).some(([lang, form]) => known.has(`${lang}:${normalise(form)}`))).length;
    return { entries, languages, starterMissing };
  };

  app.get('/api/team/glossary', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    return reply.send(view(account.churchId));
  });

  app.post('/api/team/glossary', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const body = parseBody(entryBody, request.body);
    const entry = ctx.glossary.add(account.churchId, body);
    return reply.status(201).send({ entry });
  });

  app.put('/api/team/glossary/:id', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const { id } = request.params as { id: string };
    const body = parseBody(entryBody, request.body);
    return reply.send({ entry: ctx.glossary.update(account.churchId, id, body) });
  });

  app.delete('/api/team/glossary/:id', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const { id } = request.params as { id: string };
    ctx.glossary.remove(account.churchId, id);
    return reply.send({ ok: true });
  });

  /** Adds the built-in starter terms the church does not have yet. */
  app.post('/api/team/glossary/starter', (request, reply) => {
    const { account } = requireTeam(ctx, request);
    const added = ctx.glossary.addStarter(account.churchId);
    return reply.send({ added, ...view(account.churchId) });
  });

  /** Exactly what the live engine is given for one language: lets the team see the glossary is in. */
  app.get('/api/team/glossary/live-instruction', (request, reply) => {
    const { account } = requireAuth(ctx, request);
    const { language } = parseBody(z.object({ language: z.string().regex(/^[a-z]{2,3}(-[a-z]{2,4})?$/i) }), request.query);
    return reply.send({ language, instruction: liveInstruction(ctx.glossary.list(account.churchId), language) });
  });
}
