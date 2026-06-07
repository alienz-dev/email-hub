# email-hub

Self-hosted email management hub that polls IMAP mailboxes, classifies emails with an LLM, and delivers urgent alerts and daily digests via Telegram.

## Architecture

```
                    +-----------+
                    |  IMAP     |  (Stalwart/Gmail/etc)
                    |  Mailbox  |
                    +-----+-----+
                          |
                    fetchNew(uid)
                          |
                    +-----v-----+
                    |  Security  |  SPF/DKIM, phishing, URL checks
                    |  Scanner   |
                    +-----+-----+
                          |
                    +-----v-----+
                    |  Rules     |  Deterministic sender/subject rules
                    |  Engine    |
                    +-----+-----+
                          |
                   (unmatched only)
                          |
                    +-----v-----+
                    |   LLM      |  DeepSeek / OpenAI-compatible
                    | Classifier |
                    +-----+-----+
                          |
              +-----------+-----------+
              |                       |
        +-----v-----+          +-----v-----+
        |  Telegram  |          |  SQLite   |
        |  Notifier  |          |  State DB |
        +-----------+          +-----------+
              |                       |
        alerts + digest         processed_emails
                                sender_profiles
                                digest_log
```

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Copy and edit config
cp email-hub.yaml.example email-hub.yaml
# Edit email-hub.yaml with your IMAP credentials, LLM API key, and Telegram bot token

# 3. Build
npm run build

# 4. Run a one-shot poll
npx email-hub poll

# 5. Generate and send today's digest
npx email-hub digest --send
```

## Configuration

Configuration lives in `email-hub.yaml` (or pass `--config <path>`). Secrets support `${env/VAR}` interpolation from environment variables or the `pass` password store.

See [email-hub.yaml](email-hub.yaml) for a full annotated example.

### Required Fields

| Field | Description |
|---|---|
| `imap.host` | IMAP server hostname |
| `imap.user` | IMAP username |
| `imap.password` | IMAP password (use `${pass/path}`) |
| `llm.api_key` | LLM provider API key |
| `telegram.bot_token` | Telegram bot token |
| `telegram.chat_id` | Telegram chat ID for notifications |

### Optional Fields

| Field | Default | Description |
|---|---|---|
| `imap.port` | `993` | IMAP port |
| `imap.tls` | `true` | Use TLS |
| `llm.provider` | `deepseek` | LLM provider name |
| `llm.model` | `deepseek-v4-flash` | Model identifier |
| `llm.base_url` | `https://api.deepseek.com/v1` | OpenAI-compatible API base URL |
| `llm.max_body_chars` | `2000` | Max email body chars sent to LLM |
| `digest.time` | `10:50` | Daily digest time (HH:MM) |
| `digest.timezone` | `Australia/Sydney` | Timezone for digest scheduling |
| `digest.channel` | `telegram` | Digest delivery: `email`, `telegram`, or `both` |
| `db_path` | `./data/email-hub.db` | SQLite database path |

### Rules

Deterministic classification rules are evaluated before the LLM. First match wins.

```yaml
rules:
  - sender: "*@bank.com"         # glob pattern
    urgency: critical
  - sender_domain: "paypal.com"  # exact domain
    urgency: critical
  - subject_contains: "invoice"
    category: action_required
    urgency: high
```

## CLI Commands

```
email-hub [options] <command>

Options:
  -V, --version          output version number
  -c, --config <path>    config file path (default: email-hub.yaml)
  -h, --help             display help

Commands:
  poll                   fetch and classify new emails (one-shot)
  digest [--send]        generate daily digest (optionally send to Telegram)
  alerts                 show critical alerts from the last 24h
  read <id>              read full email by message ID or UID
  status                 show processing stats and urgency breakdown
  send-alert             send a test alert to Telegram
```

## Cron Setup

### Poll every 5 minutes

```cron
*/5 * * * * cd /path/to/email-hub && npx email-hub poll >> /var/log/email-hub.log 2>&1
```

### Daily digest at 10:50 AM (configurable)

```cron
50 10 * * * cd /path/to/email-hub && npx email-hub digest --send >> /var/log/email-hub-digest.log 2>&1
```

## Environment Variables

| Variable | Description |
|---|---|
| `LOG_LEVEL` | `debug`, `info` (default), `warn`, `error` |
| `EMAIL_HUB_CONFIG` | Override default config path |

## Troubleshooting

**Connection refused to IMAP**
Verify `imap.host` and `imap.port`. For self-hosted mail servers behind NAT, use the public hostname (not a bare IP) so TLS certificate validation passes.

**LLM classification returns "Classification failed"**
Check `llm.api_key` and `llm.base_url`. Test with `LOG_LEVEL=debug` to see the raw API response. Ensure the model name is correct for your provider.

**Telegram alerts not arriving**
Run `npx email-hub send-alert` to verify bot connectivity. Confirm `telegram.chat_id` matches your chat (use `@userinfobot` to find it). Ensure the bot has been started (`/start` in the chat).

**Digest sent multiple times**
The digest log prevents duplicate sends per day. If the database was reset, the guard is lost. Check `digest_log` table in the SQLite database.

**TLS certificate errors**
For self-hosted servers with mismatched certificates, the IMAP client is configured with `rejectUnauthorized: false`. This is intentional for IP-based connections to servers with hostname-mismatched certs. Use a proper hostname when possible.

## License

MIT
