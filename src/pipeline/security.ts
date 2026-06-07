import type { Email, SecurityFlags } from '../types.js';

const URGENCY_KEYWORDS = [
  'urgent', 'action required', 'immediate', 'asap', 'time-sensitive',
  'deadline', 'expires', 'overdue', 'past due', 'final notice',
  'last warning', 'account suspended', 'verify your account',
];

const SUSPICIOUS_EXTENSIONS = ['.exe', '.scr', '.js', '.vbs', '.bat', '.cmd', '.ps1', '.msi'];

const IP_URL_REGEX = /https?:\/\/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/;
const LINK_REGEX = /href="([^"]+)"[^>]*>([^<]+)</gi;

export function scanSecurity(email: Email): SecurityFlags {
  const body = email.textBody + (email.htmlBody || '');
  const subject = email.subject.toLowerCase();

  // Check for IP-based URLs
  const ipUrls = IP_URL_REGEX.test(body);

  // Check for mismatched display/link domains
  let mismatchedDomains = false;
  const linkMatches = [...body.matchAll(LINK_REGEX)];
  for (const match of linkMatches) {
    const href = match[1];
    const display = match[2];
    try {
      const hrefDomain = new URL(href).hostname;
      const displayDomain = extractDomain(display);
      if (displayDomain && hrefDomain !== displayDomain && !hrefDomain.includes(displayDomain)) {
        mismatchedDomains = true;
        break;
      }
    } catch {}
  }

  // Check for suspicious attachments
  const suspiciousAttachments = email.attachments.some(a =>
    SUSPICIOUS_EXTENSIONS.some(ext => a.filename?.toLowerCase().endsWith(ext))
  );

  // Check SPF/DKIM headers
  const authResults = email.headers['authentication-results'] || '';
  const spfFail = authResults.includes('spf=fail') || authResults.includes('spd=fail');
  const dkimFail = authResults.includes('dkim=fail');

  // Check urgency keywords in subject
  const urgencyKeywords = URGENCY_KEYWORDS.filter(kw => subject.includes(kw));

  // Phishing indicators
  const phishingIndicators: string[] = [];
  if (ipUrls) phishingIndicators.push('IP-based URLs found');
  if (mismatchedDomains) phishingIndicators.push('Mismatched display/link domains');
  if (suspiciousAttachments) phishingIndicators.push('Suspicious attachment types');
  if (spfFail) phishingIndicators.push('SPF check failed');
  if (dkimFail) phishingIndicators.push('DKIM check failed');

  return {
    ipUrls,
    mismatchedDomains,
    suspiciousAttachments,
    spfFail,
    dkimFail,
    urgencyKeywords,
    phishingIndicators,
  };
}

function extractDomain(text: string): string | null {
  // Try to extract domain from display text
  const domainMatch = text.match(/([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}/);
  return domainMatch ? domainMatch[0] : null;
}
