# email-hub — Design Spec

## Problem
Self-hosted Stalwart email on a VPS. Need a generic email management system that:
1. Processes incoming emails automatically
2. Sends a daily digest summarizing all mail
3. Detects urgency and sends immediate alerts
4. Provides a clean user interaction model

## Key Research Findings

### Stalwart Integration — IMAP Polling
Stalwart on this VPS is configured as a **pull aggregator** — it fetches emails from 8 external accounts (Gmail, Outlook, QQ, 139) via IMAP. There is no inbound SMTP, so MTA Hooks are not applicable.

The `openclaw` account on Stalwart aggregates all fetched emails. email-hub polls this single IMAP account (port 11143, TLS) for new messages using IMAP IDLE or periodic polling.

**JMAP** (RFC 8621) is also available as an alternative to IMAP for reading/searching.

### Existing Packages
| Package | Purpose | Notes |
|---------|---------|-------|
| `jmap-kit` | JMAP SDK (TypeScript) | Type-safe, Zod-based, 710KB |
| `@postalsys/email-ai-tools` | Email AI processing | Nodemailer-based, text extraction, LLM integration |
| `@postalsys/email-text-tools` | Email text extraction | Body parsing, text cleaning |
| `mailparser` | Email parsing | Mature, widely used |
| `resend` | Email sending API | Clean DX, for sending digest emails |
| `node-notifier` | Desktop notifications | macOS/Windows/Linux native notifications |
| `@better_openclaw/betteremail` | Email digest plugin | Gmail polling, dedup, state tracking — reference implementation |

### UX Patterns (from research)
- **Himalaya** (Rust CLI) as programmatic email backend — JSON output, scriptable
- **Three-tier autonomy**: auto (archive spam), suggest (draft replies), escalate (financial/legal)
- **Local LLM** (Ollama) for privacy-first processing
- **Structured JSON output** from LLM with strict schema
- **Code-level phishing detection** before LLM sees content
- **Human-in-the-loop** for sensitive actions

---

## Architecture

```
┌─────────────────────────────────────────────────────┐
│                    email-hub                          │
│                                                       │
│  ┌──────────┐    ┌──────────┐    ┌──────────┐       │
│  │ Stalwart │    │ Generic  │    │  Gmail   │       │
│  │ IMAP     │    │  IMAP    │    │  API     │       │
│  │ (poll)   │    │          │    │          │       │
│  └────┬─────┘    └────┬─────┘    └────┬─────┘       │
│       └────────────────┼──────────────┘              │
│                        ▼                              │
│               ┌────────────────┐                     │
│               │  Mail Adapter  │  ← pluggable        │
│               └───────┬────────┘                     │
│                       ▼                               │
│          ┌────────────────────────┐                  │
│          │   Processing Pipeline  │                  │
│          │                        │                  │
│          │  1. Parse (mailparser) │                  │
│          │  2. Security scan      │                  │
│          │     (code-level flags) │                  │
│          │  3. Classify (LLM)     │                  │
│          │  4. Summarize (LLM)    │                  │
│          │  5. Extract actions    │                  │
│          └────┬──────────┬───────┘                  │
│               │          │                            │
│          ┌────▼───┐ ┌────▼──────┐                   │
│          │ Urgent │ │  Digest   │                   │
│          │ Alert  │ │  Builder  │                   │
│          └────┬───┘ └────┬──────┘                   │
│               │          │                            │
│  ┌────────────┼──────────┼────────────┐             │
│  ▼            ▼          ▼            ▼             │
│ Telegram    ntfy     Email/HTML    CLI/TUI          │
│  bot       push     digest      commands            │
│                                                       │
│  ┌──────────────────────────────────┐               │
│  │        SQLite state DB           │               │
│  │  (processed, rules, feedback,    │               │
│  │   sender profiles, digest log)   │               │
│  └──────────────────────────────────┘               │
└─────────────────────────────────────────────────────┘
```

---

## Components

### 1. Mail Source Adapters
Pluggable input layer. Each adapter implements:
```typescript
interface MailSource {
  name: string;
  connect(): Promise<void>;
  fetchNew(since: Date): Promise<Email[]>;
  markProcessed(id: string): Promise<void>;
  disconnect(): Promise<void>;
}
```

**Implementations:**
- `StalwartIMAP` — IMAP poll/IDLE to Stalwart's openclaw account (primary)
- `StalwartJMAP` — JMAP client for reading/searching (secondary, for reprocessing)
- `GenericIMAP` — IMAP polling for any mail server (fallback)
- `GmailAPI` — Gmail API adapter (future)

### 2. Processing Pipeline

**Step 1: Parse**
- `mailparser` for RFC 2822 parsing
- Extract: sender, recipients, subject, body (text + html), attachments, headers, dates
- Thread detection via `Message-ID` / `In-Reply-To` / `References`

**Step 2: Security Scan (code-level, no LLM)**
- Phishing indicators: IP-based URLs, mismatched display/link domains
- Sender domain vs. claimed identity mismatch
- Suspicious attachment types (.exe, .scr, .js)
- SPF/DKIM/DMARC pass/fail from headers
- Urgency keywords in subject (URGENT, ACTION REQUIRED, etc.)

**Step 3: Classify (LLM)**
- Structured JSON output with strict schema:
```typescript
interface Classification {
  category: 'urgent' | 'action_required' | 'fyi' | 'newsletter' | 'notification' | 'spam';
  urgency: 'critical' | 'high' | 'medium' | 'low';
  summary: string;           // one sentence
  action_items: string[];    // extracted TODOs
  key_dates: string[];       // deadlines mentioned
  key_amounts: string[];     // financial amounts
  suggested_action: 'reply' | 'archive' | 'flag' | 'forward' | 'schedule';
  rationale: string;         // why this classification
  red_flags: string[];       // concerns (empty if none)
}
```

**Step 4: Summarize**
- Per-email one-liner for digest
- Batch summary: "23 emails: 2 urgent, 5 action required, 16 informational"

**Step 5: Extract Actions**
- Meeting requests → calendar events
- Deadlines → reminders
- Questions → action items requiring reply

### 3. Urgency Alert System

**Alert tiers:**
| Tier | Trigger | Channel | Response |
|------|---------|---------|----------|
| Critical | Financial, security, from VIP | Telegram + ntfy push | Immediate |
| High | Action required, deadline today | Telegram message | Within hour |
| Medium | Needs attention, no deadline | Digest only | Daily |
| Low | FYI, newsletter, notification | Digest only | Daily |

**VIP/Whitelist system:**
- Config file defines important senders, domains, keywords
- Override LLM classification for known patterns
- Example: `@company.com` always high, `@bank.com` always critical

**Alert dedup:**
- Don't re-alert for the same email thread
- Cooldown period per sender (don't spam if 10 emails from same person)

### 4. Daily Digest

**Format:**
```
📬 Daily Email Digest — Mon, Jun 7
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

📊 Summary: 23 emails (2 urgent, 5 action, 16 info)

🔴 URGENT (2)
  • "Wire transfer confirmation" — bank@finance.com
    Amount: $12,500 to Acme Corp. Verify by 5pm.
  • "Server down in prod" — alerts@infra.io
    us-east-1 unreachable since 14:32 UTC.

🟡 ACTION REQUIRED (5)
  • "Q2 report review" — sarah@company.com
    Review attached PDF, deadline Wed Jun 10.
  • "Meeting reschedule" — calendar@...
    ...

ℹ️ FYI / NEWSLETTERS (16)
  • 5 newsletters archived
  • 3 notifications processed
  • 8 informational — view full list: email-hub digest --detail
```

**Delivery:**
- Primary: email (HTML template via Resend or direct SMTP)
- Secondary: Telegram message
- Configurable delivery time (default: 8:00 AM)

### 5. User Interaction

**CLI Commands:**
```bash
email-hub status              # show processing status
email-hub digest              # show today's digest in terminal
email-hub digest --detail     # full digest with all emails
email-hub alerts              # show pending alerts
email-hub read <id>           # read full email
email-hub classify <id> <cat> # override classification
email-hub rule add            # add sender/domain rule
email-hub rule list           # show all rules
email-hub config              # interactive configuration
email-hub poll                # one-shot IMAP poll + process
email-hub watch               # continuous IMAP IDLE watcher
```

**Telegram Bot:**
```
/digest          → today's digest
/alerts          → pending urgent items
/read <id>       → read email inline
/archive <id>    → quick archive
/snooze <id> 3d  → snooze for 3 days
/rules           → manage rules
/settings        → bot settings
```

**Feedback loop:**
- Reply to classification: "not urgent" → adjusts future for that sender
- Thumbs up/down on Telegram alerts → trains LLM preferences
- SQLite stores all corrections for future reference

### 6. LLM Strategy

**Default: DeepSeek V4 Pro** (via `DEEPSEEK_API_KEY` in pass)
- Fallback: OpenRouter (routes to any model)
- API: OpenAI-compatible at `https://api.deepseek.com/v1`
- Cloud LLM only sees: sender, subject, first 2000 chars of body
- No attachment content sent to cloud LLM
- User can opt for full-local processing (Ollama)

**Cost control:**
- Batch classify emails (send 5-10 per LLM call)
- Cache sender profiles (same sender → reuse classification patterns)
- Only classify emails that don't match deterministic rules

### 7. Configuration

```yaml
# email-hub.yaml
mail_source:
  type: stalwart_mta_hook  # or: stalwart_jmap, imap, gmail
  stalwart:
    hook_port: 8082
    jmap_url: https://mail.example.com/jmap
    jmap_token: ${JMAP_TOKEN}

processing:
  llm:
    provider: deepseek       # or: openrouter, ollama
    model: deepseek-v4-pro
    api_key: ${DEEPSEEK_API_KEY}
    base_url: https://api.deepseek.com/v1
    max_body_chars: 2000
  rules:
    - sender: "*@bank.com"
      urgency: critical
    - sender: "*@company.com"
      urgency: high
    - subject_contains: "unsubscribe"
      category: newsletter
      urgency: low

alerts:
  telegram:
    bot_token: ${TELEGRAM_BOT_TOKEN}
    chat_id: ${TELEGRAM_CHAT_ID}
  ntfy:
    url: https://ntfy.sh/my-email-alerts
    priority: urgent

digest:
  time: "08:00"
  timezone: UTC+10
  channel: email           # or: telegram, both
  email_from: digest@example.com
  email_to: me@example.com

state:
  db: ./data/email-hub.db
```

---

## Tech Stack

| Layer | Choice | Why |
|-------|--------|-----|
| Runtime | Node.js + TypeScript | Existing scaffold, type safety |
| Email parsing | `mailparser` | Mature, battle-tested |
| JMAP client | `jmap-kit` | Type-safe, Zod-based |
| Email sending | Direct SMTP via Stalwart | No external dependency |
| HTML templates | Handlebars + MJML | Email-safe responsive HTML |
| Database | `better-sqlite3` | Fast, zero-config, single file |
| LLM | DeepSeek V4 Pro (OpenAI-compatible) | 17x cheaper than Claude, strong email understanding |
| Telegram | `grammy` | Modern, well-maintained |
| Notifications | `node-notifier` (desktop), ntfy (push) | Native + HTTP |
| CLI | `commander` + `chalk` | Standard CLI patterns |
| IMAP client | `imapflow` | Modern IMAP client with IDLE support |
| Scheduling | `node-cron` | Daily digest trigger |

---

## Deployment

### Same VPS as Stalwart
```
VPS (152.67.97.15)
├── Stalwart Mail Server (IMAP:11143, SMTP:11587, HTTP:11080)
├── email-hub (on Mac Mini, polls VPS IMAP)
│   ├── IMAP poller (connects to VPS:11143)
│   ├── Daily digest scheduler (node-cron, 10:50 AM)
│   └── Telegram bot (long-polling)
└── SQLite DB at ~/projects/email-hub/data/email-hub.db
```

### IMAP Connection
email-hub connects to Stalwart's IMAP server to poll for new messages:
```
Host: 152.67.97.15
Port: 11143 (TLS)
User: openclaw
Auth: password (from pass: stalwart/openclaw)
```

All 8 external accounts (Gmail, Outlook, QQ, 139) are fetched into this single mailbox by Stalwart's fetch system.

---

## Open Questions

1. **Telegram vs ntfy vs both for alerts?** — Telegram for interactive use, ntfy for simple push. Recommend both.
2. **Claude API vs local LLM?** — Start with Claude (quality), add Ollama option later.
3. **Multi-account?** — Design supports it but start with single Stalwart account.
4. **Web dashboard?** — Not in v1. CLI + Telegram covers the interaction needs.
5. **Email reply drafting?** — v2 feature. Requires more autonomy control.
