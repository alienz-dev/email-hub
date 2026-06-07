import { readFileSync } from 'node:fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { loadConfig } from '../config.js';
import { StateDB } from '../db/state.js';
import { ImapPoller } from '../imap/poller.js';
import { scanSecurity } from '../pipeline/security.js';
import { Classifier } from '../pipeline/classifier.js';
import { TelegramNotifier } from '../output/telegram.js';
import { buildDigest, formatDigestText } from '../output/digest.js';
import { logger } from '../lib/logger.js';
import type { ClassifiedEmail } from '../types.js';

function getVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf-8'));
    return pkg.version;
  } catch {
    return '0.0.0';
  }
}

const DEFAULT_CLASSIFICATION = {
  category: 'fyi' as const,
  urgency: 'medium' as const,
  summary: 'Classification failed',
  actionItems: [],
  keyDates: [],
  keyAmounts: [],
  suggestedAction: 'archive' as const,
  rationale: 'Classification failed',
  redFlags: [],
};

async function processEmails(configPath?: string): Promise<ClassifiedEmail[]> {
  const config = loadConfig(configPath);
  const db = new StateDB(config.dbPath);
  const poller = new ImapPoller(config.imap);

  try {
    await poller.connect();
    const lastUid = db.getLastProcessedUid();
    logger.info('Fetching new emails', { sinceUid: lastUid });

    const emails = await poller.fetchNew(lastUid);
    if (emails.length === 0) {
      logger.info('No new emails found');
      return [];
    }

    logger.info('Classifying emails', { count: emails.length });

    // Security scan
    const securityFlags = emails.map(e => scanSecurity(e));

    // LLM classification
    const classifier = new Classifier(config.llm, config.rules);
    const classifications = await classifier.classify(emails, securityFlags);

    // Build classified emails and save
    const classified: ClassifiedEmail[] = emails.map((email, i) => ({
      email,
      classification: classifications[i] || DEFAULT_CLASSIFICATION,
      securityFlags: securityFlags[i],
      processedAt: new Date(),
    }));

    for (const ce of classified) {
      db.saveProcessed(ce);
      db.updateSenderProfile(ce.email.from.address, ce.classification.category, ce.classification.urgency);
    }

    // Update last UID
    const maxUid = Math.max(...emails.map(e => e.uid));
    db.setLastProcessedUid(maxUid);

    return classified;
  } finally {
    await poller.disconnect();
    try { db.close(); } catch {}
  }
}

function withErrorHandling(fn: (...args: any[]) => Promise<void>) {
  return async (...args: any[]) => {
    try {
      await fn(...args);
    } catch (err) {
      logger.error('Command failed', { error: err instanceof Error ? err.message : String(err) });
      process.exit(1);
    }
  };
}

export function createProgram(): Command {
  const program = new Command()
    .name('email-hub')
    .description('Email management hub with LLM classification')
    .version(getVersion())
    .option('-c, --config <path>', 'Config file path');

  program
    .command('poll')
    .description('Fetch and classify new emails (one-shot)')
    .action(withErrorHandling(async (_opts, command) => {
      const configPath = command.parent.opts().config;
      const classified = await processEmails(configPath);
      if (classified.length > 0) {
        console.log(chalk.green(`\nProcessed ${classified.length} emails:`));
        for (const ce of classified) {
          const urgency = ce.classification.urgency;
          const color = urgency === 'critical' ? 'red' : urgency === 'high' ? 'yellow' : 'gray';
          console.log(chalk[color](`  [${urgency}] ${ce.email.subject} — ${ce.email.from.address}`));
          console.log(chalk.gray(`    ${ce.classification.summary}`));
        }
      }
    }));

  program
    .command('digest')
    .description('Generate and show/send today\'s digest')
    .option('--send', 'Send digest to Telegram')
    .action(withErrorHandling(async (opts, command) => {
      const configPath = command.parent.opts().config;
      const config = loadConfig(configPath);
      const db = new StateDB(config.dbPath);

      try {
        const emails = db.getRecentEmails(24);
        if (emails.length === 0) {
          console.log(chalk.gray('No emails in the last 24 hours.'));
          return;
        }

        const digest = buildDigest(emails);
        console.log(formatDigestText(digest));

        if (opts.send) {
          const telegram = new TelegramNotifier(config.telegram);
          const sent = await telegram.sendDigest(digest);
          if (sent) {
            const today = new Date().toLocaleDateString('en-CA', { timeZone: config.digest.timezone });
            if (!db.hasDigestBeenSent(today)) {
              db.logDigest(today, emails.length, 'telegram');
            }
            console.log(chalk.green('\nDigest sent to Telegram'));
          } else {
            console.log(chalk.red('\nFailed to send digest'));
          }
        }
      } finally {
        try { db.close(); } catch {}
      }
    }));

  program
    .command('alerts')
    .description('Show pending critical alerts')
    .action(withErrorHandling(async (_opts, command) => {
      const configPath = command.parent.opts().config;
      const config = loadConfig(configPath);
      const db = new StateDB(config.dbPath);

      try {
        const emails = db.getRecentEmails(24);
        const critical = emails.filter(e => e.classification.urgency === 'critical');

        if (critical.length === 0) {
          console.log(chalk.gray('No critical alerts in the last 24 hours.'));
          return;
        }

        console.log(chalk.red(`\n${critical.length} Critical Alerts:\n`));
        for (const ce of critical) {
          console.log(chalk.red(`  ${ce.email.subject}`));
          console.log(chalk.gray(`    From: ${ce.email.from.address}`));
          console.log(chalk.gray(`    ${ce.classification.summary}`));
          console.log();
        }
      } finally {
        try { db.close(); } catch {}
      }
    }));

  program
    .command('read <id>')
    .description('Read full email by message ID')
    .action(withErrorHandling(async (id: string, _opts, command) => {
      const configPath = command.parent.opts().config;
      const config = loadConfig(configPath);
      const db = new StateDB(config.dbPath);

      try {
        const emails = db.getRecentEmails(168); // 7 days
        const email = emails.find(e => e.email.messageId === id || e.email.uid.toString() === id);

        if (!email) {
          console.log(chalk.red(`Email not found: ${id}`));
          return;
        }

        console.log(chalk.bold(`\n${email.email.subject}`));
        console.log(chalk.gray(`From: ${email.email.from.name || ''} <${email.email.from.address}>`));
        console.log(chalk.gray(`Date: ${email.email.date.toISOString()}`));
        console.log(chalk.gray(`Category: ${email.classification.category} | Urgency: ${email.classification.urgency}`));
        console.log();
        console.log(email.email.textBody || '(no text body)');
      } finally {
        try { db.close(); } catch {}
      }
    }));

  program
    .command('status')
    .description('Show processing stats')
    .action(withErrorHandling(async (_opts, command) => {
      const configPath = command.parent.opts().config;
      const config = loadConfig(configPath);
      const db = new StateDB(config.dbPath);

      try {
        const emails24h = db.getRecentEmails(24);
        const emails7d = db.getRecentEmails(168);
        const lastUid = db.getLastProcessedUid();

        console.log(chalk.bold('\nemail-hub Status\n'));
        console.log(`  Last processed UID: ${lastUid}`);
        console.log(`  Emails (24h): ${emails24h.length}`);
        console.log(`  Emails (7d): ${emails7d.length}`);

        const byUrgency = {
          critical: emails24h.filter(e => e.classification.urgency === 'critical').length,
          high: emails24h.filter(e => e.classification.urgency === 'high').length,
          medium: emails24h.filter(e => e.classification.urgency === 'medium').length,
          low: emails24h.filter(e => e.classification.urgency === 'low').length,
        };

        console.log(`\n  Last 24h breakdown:`);
        console.log(`    Critical: ${byUrgency.critical}`);
        console.log(`    High:     ${byUrgency.high}`);
        console.log(`    Medium:   ${byUrgency.medium}`);
        console.log(`    Low:      ${byUrgency.low}`);
      } finally {
        try { db.close(); } catch {}
      }
    }));

  program
    .command('send-alert')
    .description('Send a test alert to Telegram')
    .action(withErrorHandling(async (_opts, command) => {
      const configPath = command.parent.opts().config;
      const config = loadConfig(configPath);
      const telegram = new TelegramNotifier(config.telegram);

      const testEmail: ClassifiedEmail = {
        email: {
          uid: 0,
          messageId: 'test@email-hub',
          from: { address: 'test@example.com', name: 'Test Sender' },
          to: [],
          subject: 'Test Alert',
          textBody: 'This is a test alert from email-hub.',
          date: new Date(),
          headers: {},
          attachments: [],
          references: [],
        },
        classification: {
          category: 'urgent',
          urgency: 'critical',
          summary: 'This is a test alert to verify Telegram integration.',
          actionItems: [],
          keyDates: [],
          keyAmounts: [],
          suggestedAction: 'reply',
          rationale: 'Test alert',
          redFlags: [],
        },
        securityFlags: {
          ipUrls: false,
          mismatchedDomains: false,
          suspiciousAttachments: false,
          spfFail: false,
          dkimFail: false,
          urgencyKeywords: [],
          phishingIndicators: [],
        },
        processedAt: new Date(),
      };

      const sent = await telegram.sendAlert(testEmail);
      if (sent) {
        console.log(chalk.green('Test alert sent to Telegram'));
      } else {
        console.log(chalk.red('Failed to send test alert'));
      }
    }));

  return program;
}
