import type { Env, MailSender } from "./types";

export class LocalMailStub implements MailSender {
  constructor(
    private readonly db: D1Database,
    private readonly now: () => number = Date.now
  ) {}

  async send(to: string, subject: string, body: string): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO dev_outbox(to_email, subject, body, created_at) VALUES (?, ?, ?, ?)"
      )
      .bind(to, subject, body, this.now())
      .run();
  }
}

export class NotConfiguredMailSender implements MailSender {
  readonly configured = false;

  async send(): Promise<void> {
    throw new Error("mail_not_configured");
  }
}

export function createMailSender(env: Env): MailSender {
  if (env.DEV_MODE === "true") {
    return new LocalMailStub(env.DB);
  }
  // TODO(PENDING): configure a production sender such as Cloudflare Email
  // Service or Resend after the sending domain and SPF/DKIM are ready.
  return new NotConfiguredMailSender();
}
