/**
 * The two transactional emails: an invitation and a password reset. Plain,
 * legible, in the product's voice; each has a text part and a minimal HTML part
 * with one clear action. Team email is Romanian/English bilingual-light — the
 * links speak for themselves and the church name grounds it.
 */
import type { EmailMessage } from './mailer.ts';

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:#f3f4f8;font-family:'Golos Text',system-ui,Segoe UI,sans-serif;color:#15193a">
  <div style="max-width:480px;margin:0 auto;padding:32px 24px">
    <div style="font-weight:700;font-size:18px;margin-bottom:24px">Sanctuary Voice</div>
    <div style="background:#fff;border:1px solid #e3e6f0;border-radius:20px;padding:24px">
      <h1 style="font-size:20px;margin:0 0 12px">${title}</h1>
      ${bodyHtml}
    </div>
    <p style="color:#565c7a;font-size:12px;margin-top:20px">If you were not expecting this email, you can ignore it.</p>
  </div></body></html>`;
}

function button(href: string, label: string): string {
  return `<a href="${href}" style="display:inline-block;background:#f5b83d;color:#15193a;font-weight:600;text-decoration:none;padding:12px 20px;border-radius:18px;margin:16px 0">${label}</a>`;
}

export function invitationEmail(input: { to: string; churchName: string; inviterName: string | null; acceptUrl: string }): EmailMessage {
  const who = input.inviterName ? `${input.inviterName} invited you` : 'You have been invited';
  const subject = `Join ${input.churchName} on Sanctuary Voice`;
  const text = `${who} to help run live translation for ${input.churchName} on Sanctuary Voice.

Accept the invitation and set up your sign-in here:
${input.acceptUrl}

This link expires in 7 days. If you were not expecting this, ignore this email.`;
  const html = layout(
    `Join ${input.churchName}`,
    `<p style="margin:0;color:#565c7a">${who} to help run live translation for <strong>${input.churchName}</strong>.</p>
     ${button(input.acceptUrl, 'Accept invitation')}
     <p style="margin:0;color:#565c7a;font-size:13px">This link expires in 7 days.</p>`,
  );
  return { to: input.to, subject, html, text };
}

export function passwordResetEmail(input: { to: string; churchName: string; resetUrl: string }): EmailMessage {
  const subject = 'Reset your Sanctuary Voice password';
  const text = `Someone asked to reset the password for your Sanctuary Voice account (${input.churchName}).

Choose a new password here:
${input.resetUrl}

This link expires in 1 hour. If you did not ask for this, ignore this email — your password stays the same.`;
  const html = layout(
    'Reset your password',
    `<p style="margin:0;color:#565c7a">Choose a new password for your Sanctuary Voice account (<strong>${input.churchName}</strong>).</p>
     ${button(input.resetUrl, 'Choose a new password')}
     <p style="margin:0;color:#565c7a;font-size:13px">This link expires in 1 hour. If you did not ask for this, ignore this email.</p>`,
  );
  return { to: input.to, subject, html, text };
}
