# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.1.0] - 2026-06-07

### Added
- IMAP polling with UID-based incremental fetching
- LLM-based email classification (DeepSeek / OpenAI-compatible)
- Deterministic rule engine for sender, domain, and subject pattern matching
- Security scanner: SPF/DKIM validation, phishing detection, suspicious attachment flags
- Telegram notifications for critical emails with deduplication
- Daily digest generation and delivery via Telegram
- SQLite state database with WAL mode for concurrent access
- Sender profile tracking for classification consistency
- CLI with poll, digest, alerts, read, status, and send-alert commands
- Structured JSON logging with configurable log levels
- `${env/VAR}` and `${pass/path}` secret interpolation in YAML config
- Version tracking from package.json
