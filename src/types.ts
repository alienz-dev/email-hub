// Core types for email-hub

export interface Email {
  uid: number;
  messageId: string;
  inReplyTo?: string;
  references: string[];
  threadId?: string;
  from: EmailAddress;
  to: EmailAddress[];
  cc?: EmailAddress[];
  subject: string;
  textBody: string;
  htmlBody?: string;
  date: Date;
  headers: Record<string, string>;
  attachments: Attachment[];
  sourceAccount?: string;
}

export interface EmailAddress {
  name?: string;
  address: string;
}

export interface Attachment {
  filename?: string;
  contentType: string;
  size: number;
}

export type Urgency = 'critical' | 'high' | 'medium' | 'low';
export type Category = 'urgent' | 'action_required' | 'fyi' | 'newsletter' | 'notification' | 'spam';

export interface Classification {
  category: Category;
  urgency: Urgency;
  summary: string;
  actionItems: string[];
  keyDates: string[];
  keyAmounts: string[];
  suggestedAction: 'reply' | 'archive' | 'flag' | 'forward' | 'schedule';
  rationale: string;
  redFlags: string[];
}

export interface SecurityFlags {
  ipUrls: boolean;
  mismatchedDomains: boolean;
  suspiciousAttachments: boolean;
  spfFail: boolean;
  dkimFail: boolean;
  urgencyKeywords: string[];
  phishingIndicators: string[];
}

export interface ClassifiedEmail {
  email: Email;
  classification: Classification;
  securityFlags: SecurityFlags;
  processedAt: Date;
}

export interface Alert {
  email: ClassifiedEmail;
  sentAt: Date;
  channel: 'telegram' | 'ntfy';
  dedupKey: string;
}

export interface DigestEntry {
  email: ClassifiedEmail;
  oneLineSummary: string;
}

export interface DailyDigest {
  date: Date;
  totalEmails: number;
  criticalCount: number;
  actionCount: number;
  fyiCount: number;
  newsletterCount: number;
  entries: DigestEntry[];
}

export interface SenderProfile {
  sender: string;
  domain: string;
  preferredCategory: Category;
  preferredUrgency: Urgency;
  emailCount: number;
  lastSeen: Date;
  correctionCount: number;
}

export interface ImapConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  tls: boolean;
}

export interface LlmConfig {
  provider: string;
  model: string;
  apiKey: string;
  baseUrl: string;
  maxBodyChars: number;
}

export interface TelegramConfig {
  botToken: string;
  chatId: string;
}

export interface DigestConfig {
  time: string;
  timezone: string;
  channel: 'email' | 'telegram' | 'both';
}

export interface Rule {
  sender?: string;
  senderDomain?: string;
  subjectContains?: string;
  category?: Category;
  urgency?: Urgency;
}

export interface Config {
  imap: ImapConfig;
  llm: LlmConfig;
  telegram: TelegramConfig;
  digest: DigestConfig;
  rules: Rule[];
  dbPath: string;
}
