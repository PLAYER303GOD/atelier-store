// Outgoing email. No provider is configured yet (no API key, no verified sending domain), so
// `emailSender` is null and callers keep their work pending instead of pretending it was sent.
// To enable email: implement EmailSender for a provider (e.g. Resend or Postmark) using a key
// from .env.local, and return it from getEmailSender().

export type Email = { to: string; subject: string; text: string; html?: string };

export type EmailSender = { send(email: Email): Promise<void> };

export function getEmailSender(): EmailSender | null {
  return null;
}
