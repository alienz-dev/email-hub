import type { ClassifiedEmail, DailyDigest, DigestEntry } from '../types.js';

export function buildDigest(emails: ClassifiedEmail[]): DailyDigest {
  const entries: DigestEntry[] = emails.map(email => ({
    email,
    oneLineSummary: email.classification.summary,
  }));

  // Sort by urgency: critical > high > medium > low
  const urgencyOrder = { critical: 0, high: 1, medium: 2, low: 3 };
  entries.sort((a, b) =>
    (urgencyOrder[a.email.classification.urgency] || 4) -
    (urgencyOrder[b.email.classification.urgency] || 4)
  );

  return {
    date: new Date(),
    totalEmails: emails.length,
    criticalCount: emails.filter(e => e.classification.urgency === 'critical').length,
    actionCount: emails.filter(e => e.classification.urgency === 'high').length,
    fyiCount: emails.filter(e => e.classification.urgency === 'medium').length,
    newsletterCount: emails.filter(e => e.classification.urgency === 'low').length,
    entries,
  };
}

export function formatDigestText(digest: DailyDigest): string {
  const date = digest.date.toLocaleDateString('en-AU', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const lines: string[] = [
    `📬 Daily Email Digest — ${date}`,
    '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    '',
    `📊 Summary: ${digest.totalEmails} emails`,
  ];

  if (digest.criticalCount > 0) lines.push(`  🔴 ${digest.criticalCount} critical`);
  if (digest.actionCount > 0) lines.push(`  🟡 ${digest.actionCount} action required`);
  if (digest.fyiCount > 0) lines.push(`  🔵 ${digest.fyiCount} FYI`);
  if (digest.newsletterCount > 0) lines.push(`  ⚪ ${digest.newsletterCount} newsletters`);

  // Critical items
  const critical = digest.entries.filter(e => e.email.classification.urgency === 'critical');
  if (critical.length > 0) {
    lines.push('', '🔴 URGENT');
    for (const entry of critical) {
      const sender = entry.email.email.from.name || entry.email.email.from.address;
      lines.push(`  • "${entry.email.email.subject}" — ${sender}`);
      lines.push(`    ${entry.oneLineSummary}`);
    }
  }

  // Action required
  const action = digest.entries.filter(e => e.email.classification.urgency === 'high');
  if (action.length > 0) {
    lines.push('', '🟡 ACTION REQUIRED');
    for (const entry of action.slice(0, 10)) {
      const sender = entry.email.email.from.name || entry.email.email.from.address;
      lines.push(`  • "${entry.email.email.subject}" — ${sender}`);
    }
    if (action.length > 10) {
      lines.push(`  ... and ${action.length - 10} more`);
    }
  }

  // FYI
  const fyi = digest.entries.filter(e =>
    e.email.classification.urgency === 'medium' || e.email.classification.urgency === 'low'
  );
  if (fyi.length > 0) {
    lines.push('', `ℹ️ FYI / NEWSLETTERS (${fyi.length})`);
    lines.push(`  ${fyi.length} informational emails processed`);
  }

  return lines.join('\n');
}
