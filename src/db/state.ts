import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ClassifiedEmail, SenderProfile, Category, Urgency } from '../types.js';

export class StateDB {
  private db: Database.Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('busy_timeout = 5000');
    this.migrate();
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS processed_emails (
        uid INTEGER NOT NULL,
        message_id TEXT PRIMARY KEY,
        sender TEXT NOT NULL,
        sender_domain TEXT NOT NULL,
        subject TEXT NOT NULL,
        category TEXT NOT NULL,
        urgency TEXT NOT NULL,
        summary TEXT NOT NULL,
        action_items TEXT,
        key_dates TEXT,
        key_amounts TEXT,
        suggested_action TEXT,
        rationale TEXT,
        red_flags TEXT,
        security_flags TEXT,
        processed_at TEXT NOT NULL,
        source_account TEXT
      );

      CREATE TABLE IF NOT EXISTS sender_profiles (
        sender TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        preferred_category TEXT NOT NULL,
        preferred_urgency TEXT NOT NULL,
        email_count INTEGER NOT NULL DEFAULT 1,
        last_seen TEXT NOT NULL,
        correction_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS digest_log (
        date TEXT PRIMARY KEY,
        email_count INTEGER NOT NULL,
        sent_at TEXT NOT NULL,
        channel TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS alert_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email_id TEXT NOT NULL,
        sent_at TEXT NOT NULL,
        channel TEXT NOT NULL,
        dedup_key TEXT NOT NULL UNIQUE
      );

      CREATE TABLE IF NOT EXISTS state (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_processed_sender ON processed_emails(sender);
      CREATE INDEX IF NOT EXISTS idx_processed_date ON processed_emails(processed_at);
      CREATE INDEX IF NOT EXISTS idx_processed_urgency ON processed_emails(urgency);
      CREATE INDEX IF NOT EXISTS idx_alert_dedup ON alert_log(dedup_key);
    `);
  }

  getLastProcessedUid(): number {
    const row = this.db.prepare('SELECT value FROM state WHERE key = ?').get('last_uid') as { value: string } | undefined;
    return row ? parseInt(row.value, 10) : 0;
  }

  setLastProcessedUid(uid: number) {
    this.db.prepare(`
      INSERT INTO state (key, value) VALUES ('last_uid', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(uid.toString());
  }

  isProcessed(messageId: string): boolean {
    const row = this.db.prepare('SELECT 1 FROM processed_emails WHERE message_id = ?').get(messageId);
    return !!row;
  }

  saveProcessed(email: ClassifiedEmail) {
    this.db.prepare(`
      INSERT OR IGNORE INTO processed_emails
      (uid, message_id, sender, sender_domain, subject, category, urgency, summary,
       action_items, key_dates, key_amounts, suggested_action, rationale, red_flags,
       security_flags, processed_at, source_account)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      email.email.uid,
      email.email.messageId,
      email.email.from.address,
      email.email.from.address.split('@')[1] || '',
      email.email.subject,
      email.classification.category,
      email.classification.urgency,
      email.classification.summary,
      JSON.stringify(email.classification.actionItems),
      JSON.stringify(email.classification.keyDates),
      JSON.stringify(email.classification.keyAmounts),
      email.classification.suggestedAction,
      email.classification.rationale,
      JSON.stringify(email.classification.redFlags),
      JSON.stringify(email.securityFlags),
      new Date().toISOString(),
      email.email.sourceAccount || null
    );
  }

  getSenderProfile(sender: string): SenderProfile | undefined {
    const row = this.db.prepare('SELECT * FROM sender_profiles WHERE sender = ?').get(sender) as any;
    if (!row) return undefined;
    return {
      sender: row.sender,
      domain: row.domain,
      preferredCategory: row.preferred_category as Category,
      preferredUrgency: row.preferred_urgency as Urgency,
      emailCount: row.email_count,
      lastSeen: new Date(row.last_seen),
      correctionCount: row.correction_count,
    };
  }

  updateSenderProfile(sender: string, category: Category, urgency: Urgency) {
    const domain = sender.split('@')[1] || '';
    this.db.prepare(`
      INSERT INTO sender_profiles (sender, domain, preferred_category, preferred_urgency, email_count, last_seen, correction_count)
      VALUES (?, ?, ?, ?, 1, ?, 0)
      ON CONFLICT(sender) DO UPDATE SET
        preferred_category = excluded.preferred_category,
        preferred_urgency = excluded.preferred_urgency,
        email_count = email_count + 1,
        last_seen = excluded.last_seen
    `).run(sender, domain, category, urgency, new Date().toISOString());
  }

  getRecentEmails(hours: number = 24): ClassifiedEmail[] {
    const since = new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
    const rows = this.db.prepare(`
      SELECT * FROM processed_emails WHERE processed_at >= ? ORDER BY processed_at DESC
    `).all(since) as any[];

    return rows.map(row => ({
      email: {
        uid: row.uid,
        messageId: row.message_id,
        from: { address: row.sender },
        to: [],
        subject: row.subject,
        textBody: '',
        date: new Date(row.processed_at),
        headers: {},
        attachments: [],
        references: [],
      },
      classification: {
        category: row.category as Category,
        urgency: row.urgency as Urgency,
        summary: row.summary,
        actionItems: JSON.parse(row.action_items || '[]'),
        keyDates: JSON.parse(row.key_dates || '[]'),
        keyAmounts: JSON.parse(row.key_amounts || '[]'),
        suggestedAction: row.suggested_action || 'archive',
        rationale: row.rationale || '',
        redFlags: JSON.parse(row.red_flags || '[]'),
      },
      securityFlags: JSON.parse(row.security_flags || '{}'),
      processedAt: new Date(row.processed_at),
    }));
  }

  hasAlertedToday(dedupKey: string, timezone: string = 'Australia/Sydney'): boolean {
    const today = new Date().toLocaleDateString('en-CA', { timeZone: timezone });
    const row = this.db.prepare(
      'SELECT 1 FROM alert_log WHERE dedup_key = ? AND sent_at >= ?'
    ).get(dedupKey, today);
    return !!row;
  }

  logAlert(emailId: string, channel: string, dedupKey: string) {
    this.db.prepare(`
      INSERT OR IGNORE INTO alert_log (email_id, sent_at, channel, dedup_key)
      VALUES (?, ?, ?, ?)
    `).run(emailId, new Date().toISOString(), channel, dedupKey);
  }

  hasDigestBeenSent(date: string): boolean {
    const row = this.db.prepare('SELECT 1 FROM digest_log WHERE date = ?').get(date);
    return !!row;
  }

  logDigest(date: string, emailCount: number, channel: string) {
    this.db.prepare(`
      INSERT INTO digest_log (date, email_count, sent_at, channel)
      VALUES (?, ?, ?, ?)
    `).run(date, emailCount, new Date().toISOString(), channel);
  }

  close() {
    this.db.close();
  }
}
