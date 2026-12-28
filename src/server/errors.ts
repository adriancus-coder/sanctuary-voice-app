/**
 * Application errors and the Fastify error handler.
 *
 * An `AppError` carries an HTTP status, a stable machine `code` and a message
 * that is safe to show a client. Anything else that reaches the handler is an
 * unexpected fault: it is logged in full and answered with a generic 500 so no
 * internal detail (stack, SQL, provider payload) ever leaves the server.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

export interface ErrorBody {
  readonly error: { readonly code: string; readonly message: string; readonly fields?: Record<string, string> };
}

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly fields: Record<string, string> | undefined;

  constructor(statusCode: number, code: string, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.fields = fields;
  }

  toBody(): ErrorBody {
    return { error: { code: this.code, message: this.message, ...(this.fields ? { fields: this.fields } : {}) } };
  }
}

export const badRequest = (message: string, fields?: Record<string, string>): AppError =>
  new AppError(400, 'bad_request', message, fields);
export const unauthorized = (message = 'Sign in to continue.'): AppError => new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'You do not have access to this.'): AppError => new AppError(403, 'forbidden', message);
export const notFound = (message = 'Not found.'): AppError => new AppError(404, 'not_found', message);
export const conflict = (message: string, code = 'conflict'): AppError => new AppError(409, code, message);
export const tooMany = (message = 'Too many attempts. Wait a moment and try again.'): AppError =>
  new AppError(429, 'rate_limited', message);

/** A feature whose provider is not configured or did not answer. */
export const unavailable = (message: string, code = 'unavailable'): AppError => new AppError(503, code, message);

/** Maps any thrown value to a safe status + body, logging unexpected faults. */
export function registerErrorHandler(app: FastifyInstance, options: { spaIndexFile?: string; page?: (url: string) => string | null } = {}): void {
  app.setErrorHandler((err: unknown, request: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof AppError) {
      if (err.statusCode >= 500) request.log.error({ err, code: err.code }, err.message);
      else request.log.info({ code: err.code, status: err.statusCode }, err.message);
      return reply.status(err.statusCode).send(err.toBody());
    }
    // Fastify validation / rate-limit errors carry a numeric statusCode.
    const maybe = err as { statusCode?: number; code?: string; message?: string; validation?: unknown };
    if (typeof maybe.statusCode === 'number' && maybe.statusCode < 500) {
      const code = maybe.statusCode === 429 ? 'rate_limited' : maybe.statusCode === 404 ? 'not_found' : 'bad_request';
      const message = maybe.statusCode === 404 ? 'Not found.' : (maybe.message ?? 'Request could not be processed.');
      return reply.status(maybe.statusCode).send({ error: { code, message } } satisfies ErrorBody);
    }
    request.log.error({ err }, 'unhandled error');
    return reply.status(500).send({ error: { code: 'internal', message: 'Something went wrong. Please try again.' } } satisfies ErrorBody);
  });

  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    // A church's own address: the shell, naming that church's installable app.
    const page = request.method === 'GET' ? (options.page?.(request.url) ?? null) : null;
    if (page !== null) return reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').send(page);
    // The listener/team app is a single page: any GET that is not an API call and
    // not a missing asset is a client route (e.g. the permanent /<church-slug>
    // address), so serve the app shell and let it route.
    if (options.spaIndexFile !== undefined && request.method === 'GET' && !request.url.startsWith('/api/') && !request.url.startsWith('/assets/')) {
      return reply.type('text/html').sendFile(options.spaIndexFile);
    }
    return reply.status(404).send({ error: { code: 'not_found', message: 'Not found.' } } satisfies ErrorBody);
  });
}
