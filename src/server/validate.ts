/** Parses a request body with a zod schema, raising a structured 400 on failure. */
import type { ZodType } from 'zod';
import { badRequest } from './errors.ts';

export function parseBody<T>(schema: ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.map((p) => String(p)).join('.') || '_';
      fields[key] ??= issue.message;
    }
    throw badRequest('Please check the highlighted fields.', fields);
  }
  return result.data;
}
