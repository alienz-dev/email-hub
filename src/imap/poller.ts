import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { logger } from '../lib/logger.js';
import type { Email, ImapConfig } from '../types.js';

export class ImapPoller {
  private client: ImapFlow;
  private config: ImapConfig;
  private connected = false;

  constructor(config: ImapConfig) {
    this.config = config;
    this.client = new ImapFlow({
      host: config.host,
      port: config.port,
      secure: config.tls,
      auth: {
        user: config.user,
        pass: config.password,
      },
      tls: {
        // VPS uses Let's Encrypt cert for mail.mingli.world
        // but connection is to IP 152.67.97.15 so hostname won't match
        rejectUnauthorized: false,
      },
      logger: false,
    });
  }

  async connect(): Promise<void> {
    await this.client.connect();
    this.connected = true;
  }

  async disconnect(): Promise<void> {
    if (!this.connected) return;
    try {
      await this.client.logout();
    } catch {
      // Connection may already be closed
    }
    this.connected = false;
  }

  async fetchNew(sinceUid: number, limit: number = 5): Promise<Email[]> {
    const lock = await this.client.getMailboxLock('INBOX');
    const emails: Email[] = [];

    try {
      const mailbox = this.client.mailbox;
      if (!mailbox || mailbox.exists === 0) return emails;

      // Fetch messages with UID > sinceUid
      // If sinceUid is 0, fetch the most recent 'limit' messages
      const query = sinceUid > 0
        ? { uid: `${sinceUid + 1}:*` }
        : { seq: `${Math.max(1, mailbox.exists - limit + 1)}:*` };

      let count = 0;
      for await (const message of this.client.fetch(query, {
        uid: true,
        envelope: true,
        source: true,
        bodyStructure: true,
      })) {
        try {
          if (!message.source) continue;
          const parsed = await simpleParser(message.source);
          const email: Email = {
            uid: message.uid,
            messageId: parsed.messageId || `${message.uid}@email-hub`,
            inReplyTo: parsed.inReplyTo || undefined,
            references: parsed.references
              ? (Array.isArray(parsed.references) ? parsed.references : [parsed.references as string])
              : [],
            from: {
              name: parsed.from?.value[0]?.name,
              address: parsed.from?.value[0]?.address || 'unknown',
            },
            to: (Array.isArray(parsed.to) ? parsed.to.flatMap(t => t.value) : (parsed.to?.value || [])).map((a: any) => ({
              name: a.name,
              address: a.address || 'unknown',
            })),
            cc: (Array.isArray(parsed.cc) ? parsed.cc.flatMap(c => c.value) : (parsed.cc?.value || [])).map((a: any) => ({
              name: a.name,
              address: a.address || 'unknown',
            })),
            subject: parsed.subject || '(no subject)',
            textBody: parsed.text || '',
            htmlBody: parsed.html || undefined,
            date: parsed.date || new Date(),
            headers: Object.fromEntries(
              [...parsed.headers.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])
            ),
            attachments: (parsed.attachments || []).map((a: any) => ({
              filename: a.filename,
              contentType: a.contentType,
              size: a.size,
            })),
          };
          emails.push(email);
          count++;
        } catch (err) {
          logger.error('Failed to parse message', { uid: message.uid, error: err instanceof Error ? err.message : String(err) });
        }
      }
    } finally {
      lock.release();
    }

    return emails;
  }

  async getMailboxStatus(): Promise<{ total: number; unseen: number }> {
    const status = await this.client.status('INBOX', { messages: true, unseen: true });
    return {
      total: status.messages || 0,
      unseen: status.unseen || 0,
    };
  }
}
