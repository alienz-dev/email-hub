import { Bot } from 'grammy';
import { logger } from '../lib/logger.js';
import type { ClassifiedEmail, DailyDigest, TelegramConfig } from '../types.js';

export class TelegramNotifier {
  private bot: Bot;
  private chatId: string;

  constructor(config: TelegramConfig) {
    this.bot = new Bot(config.botToken);
    this.chatId = config.chatId;
  }

  async sendAlert(email: ClassifiedEmail): Promise<boolean> {
    const emoji = this.getUrgencyEmoji(email.classification.urgency);
    const sender = email.email.from.name || email.email.from.address;

    const message = [
      `${emoji} <b>URGENT EMAIL</b>`,
      '',
      `📧 <b>${this.escape(email.email.subject)}</b>`,
      `👤 ${this.escape(sender)}`,
      `📝 ${this.escape(email.classification.summary)}`,
      '',
      `💡 ${this.escape(email.classification.rationale)}`,
    ].join('\n');

    try {
      await this.bot.api.sendMessage(this.chatId, message, { parse_mode: 'HTML' });
      return true;
    } catch (err) {
      logger.error('Failed to send Telegram alert', { error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }

  async sendDigest(digest: DailyDigest): Promise<boolean> {
    const date = digest.date.toLocaleDateString('en-AU', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });

    const lines: string[] = [
      `📬 <b>Daily Email Digest — ${this.escape(date)}</b>`,
      '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
      '',
      `📊 <b>Summary:</b> ${digest.totalEmails} emails`,
    ];

    if (digest.criticalCount > 0) lines.push(`  🔴 ${digest.criticalCount} critical`);
    if (digest.actionCount > 0) lines.push(`  🟡 ${digest.actionCount} action required`);
    if (digest.fyiCount > 0) lines.push(`  🔵 ${digest.fyiCount} FYI`);
    if (digest.newsletterCount > 0) lines.push(`  ⚪ ${digest.newsletterCount} newsletters`);

    // Critical items
    const critical = digest.entries.filter(e => e.email.classification.urgency === 'critical');
    if (critical.length > 0) {
      lines.push('', '🔴 <b>CRITICAL</b>');
      for (const entry of critical) {
        const sender = entry.email.email.from.name || entry.email.email.from.address;
        lines.push(`• ${this.escape(entry.email.email.subject)} — ${this.escape(sender)}`);
        lines.push(`  ${this.escape(entry.oneLineSummary)}`);
      }
    }

    // Action required
    const action = digest.entries.filter(e => e.email.classification.urgency === 'high');
    if (action.length > 0) {
      lines.push('', '🟡 <b>ACTION REQUIRED</b>');
      for (const entry of action.slice(0, 10)) {
        const sender = entry.email.email.from.name || entry.email.email.from.address;
        lines.push(`• ${this.escape(entry.email.email.subject)} — ${this.escape(sender)}`);
      }
      if (action.length > 10) {
        lines.push(`  ... and ${action.length - 10} more`);
      }
    }

    // FYI / Newsletters
    const fyi = digest.entries.filter(e =>
      e.email.classification.urgency === 'medium' || e.email.classification.urgency === 'low'
    );
    if (fyi.length > 0) {
      lines.push('', `ℹ️ <b>FYI / NEWSLETTERS (${fyi.length})</b>`);
      lines.push(`  ${fyi.length} informational emails processed`);
    }

    lines.push('', `<i>${this.escape(new Date().toLocaleTimeString('en-AU'))}</i>`);

    try {
      await this.bot.api.sendMessage(this.chatId, lines.join('\n'), { parse_mode: 'HTML' });
      return true;
    } catch (err) {
      logger.error('Failed to send Telegram digest', { error: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }

  private getUrgencyEmoji(urgency: string): string {
    switch (urgency) {
      case 'critical': return '🚨';
      case 'high': return '⚠️';
      case 'medium': return '📧';
      case 'low': return '📋';
      default: return '📧';
    }
  }

  private escape(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
}
