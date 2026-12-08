/**
 * Outbound email behind a tiny interface. The in-memory mailer captures
 * messages for development and tests; the Resend mailer sends through Resend's
 * HTTP API from the sanctuaryvoice.com domain. The caller never blocks a user
 * action on delivery failing — a failed send is logged, and the flow that
 * depends on it (invite, reset) tells the user to try again rather than
 * revealing whether the address exists.
 *
 * Resend API verified against https://resend.com/docs/api-reference/emails/send-email
 * on 2026-12-07: POST https://api.resend.com/emails with a Bearer key and a
 * JSON body { from, to, subject, html, text }.
 */
import type { Logger } from '../logger.ts';
import { postJson } from '../http.ts';

export interface EmailMessage {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
  readonly text: string;
}

export interface Mailer {
  readonly kind: 'memory' | 'resend' | 'none';
  send(message: EmailMessage): Promise<void>;
}

/** Captures messages in memory; used in development and tests. */
export class MemoryMailer implements Mailer {
  readonly kind = 'memory';
  readonly sent: EmailMessage[] = [];
  readonly #log: Logger | undefined;
  constructor(log?: Logger) {
    this.#log = log;
  }
  send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
    this.#log?.info('email (memory mailer, not sent)', { to: message.to, subject: message.subject });
    return Promise.resolve();
  }
  lastTo(to: string): EmailMessage | undefined {
    return [...this.sent].reverse().find((m) => m.to.toLowerCase() === to.toLowerCase());
  }
}

/**
 * Production without an email key. Sending fails, so an invitation is reported
 * as not emailed instead of "sent", and the log says why.
 */
export class NoMailer implements Mailer {
  readonly kind = 'none';
  send(): Promise<void> {
    return Promise.reject(new Error('Email is not set up on this server (RESEND_API_KEY is missing).'));
  }
}

export class ResendMailer implements Mailer {
  readonly kind = 'resend';
  readonly #apiKey: string;
  readonly #from: string;
  readonly #log: Logger;
  constructor(input: { apiKey: string; from: string; log: Logger }) {
    this.#apiKey = input.apiKey;
    this.#from = input.from;
    this.#log = input.log;
  }
  async send(message: EmailMessage): Promise<void> {
    const res = await postJson(
      'https://api.resend.com/emails',
      { from: this.#from, to: [message.to], subject: message.subject, html: message.html, text: message.text },
      { headers: { authorization: `Bearer ${this.#apiKey}` } },
    );
    if (!res.ok) {
      this.#log.error('resend send failed', { to: message.to, status: res.status });
      throw new Error(`Resend returned ${String(res.status)}`);
    }
  }
}
