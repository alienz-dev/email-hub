# Context

## Current State
✅ **Running** — email-hub is operational with cron jobs.

## What It Does
Email management hub that polls Stalwart's IMAP server (aggregating 8 external accounts), classifies emails with DeepSeek V4 Flash, sends critical alerts via Telegram, and delivers a daily digest at 10:50 AM.

## Architecture
```
External accounts (Gmail, Outlook, QQ, 139)
  → Stalwart VPS (152.67.97.15:11143) [IMAP fetch]
    → email-hub (Mac Mini) [poll every 15 min]
      → DeepSeek V4 Flash [classify]
      → Telegram (mingxia_email_digest_bot) [alerts + digest]
      → SQLite (data/email-hub.db) [state]
```

## Key Commands
```bash
email-hub poll          # Fetch + classify new emails
email-hub digest        # Show today's digest
email-hub digest --send # Send digest to Telegram
email-hub alerts        # Show critical alerts
email-hub status        # Processing stats
```

## Cron Jobs
- `*/15 * * * *` — poll for new emails
- `50 10 * * *` — send daily digest to Telegram

## Credentials (in pass)
- `deepseek/api_key` — DeepSeek API key
- `telegram/email-digest-bot` — Telegram bot token
- `stalwart/openclaw` — IMAP credentials

## Tech Stack
- TypeScript + Node.js
- imapflow (IMAP client)
- mailparser (email parsing)
- OpenAI SDK (DeepSeek API)
- grammy (Telegram bot)
- better-sqlite3 (state)
- commander (CLI)
