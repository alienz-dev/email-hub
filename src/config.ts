import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parse as parseYaml } from 'yaml';
import type { Config } from './types.js';

const DEFAULT_CONFIG_PATH = 'email-hub.yaml';

function resolveEnvVar(value: string): string {
  return value.replace(/\$\{([^}]+)\}/g, (_, key) => {
    // Try environment variable first
    if (process.env[key]) return process.env[key]!;
    // Try pass store (key can be a pass path like "telegram/email-digest-bot")
    try {
      const result = execFileSync('pass', ['show', key], {
        encoding: 'utf-8',
        stdio: ['pipe', 'pipe', 'pipe'],
      }).trim();
      if (result) {
        const firstLine = result.split('\n')[0];
        // Handle key=value format (e.g., "password=openclaw-mail-2026", "token=8720211503:...")
        const eqIndex = firstLine.indexOf('=');
        if (eqIndex > 0 && !firstLine.startsWith('sk-')) {
          return firstLine.slice(eqIndex + 1);
        }
        return firstLine;
      }
    } catch {
      // pass not found or key missing — will be caught by validation
    }
    return '';
  });
}

function resolveEnvVars(obj: unknown): unknown {
  if (typeof obj === 'string') return resolveEnvVar(obj);
  if (Array.isArray(obj)) return obj.map(resolveEnvVars);
  if (obj && typeof obj === 'object') {
    return Object.fromEntries(
      Object.entries(obj).map(([k, v]) => [k, resolveEnvVars(v)])
    );
  }
  return obj;
}

// Transform snake_case keys in rules to camelCase
function normalizeRule(rule: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rule)) {
    const camel = k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    result[camel] = v;
  }
  return result;
}

export function loadConfig(configPath?: string): Config {
  const path = configPath || DEFAULT_CONFIG_PATH;
  const fullPath = resolve(path);

  if (!existsSync(fullPath)) {
    throw new Error(`Config file not found: ${fullPath}`);
  }

  const raw = readFileSync(fullPath, 'utf-8');
  const parsed = resolveEnvVars(parseYaml(raw)) as any;

  const config: Config = {
    imap: {
      host: parsed?.imap?.host || '',
      port: parsed?.imap?.port || 993,
      user: parsed?.imap?.user || '',
      password: parsed?.imap?.password || '',
      tls: parsed?.imap?.tls !== false,
    },
    llm: {
      provider: parsed?.llm?.provider || 'deepseek',
      model: parsed?.llm?.model || 'deepseek-v4-flash',
      apiKey: parsed?.llm?.api_key || '',
      baseUrl: parsed?.llm?.base_url || 'https://api.deepseek.com/v1',
      maxBodyChars: parsed?.llm?.max_body_chars || 2000,
    },
    telegram: {
      botToken: parsed?.telegram?.bot_token || '',
      chatId: parsed?.telegram?.chat_id || '',
    },
    digest: {
      time: parsed?.digest?.time || '10:50',
      timezone: parsed?.digest?.timezone || 'Australia/Sydney',
      channel: parsed?.digest?.channel || 'telegram',
    },
    rules: (parsed?.rules || []).map((r: Record<string, unknown>) => normalizeRule(r)) as Config['rules'],
    dbPath: parsed?.db_path || './data/email-hub.db',
  };

  // Validate critical fields
  const missing: string[] = [];
  if (!config.imap.host) missing.push('imap.host');
  if (!config.imap.user) missing.push('imap.user');
  if (!config.imap.password) missing.push('imap.password (check pass store)');
  if (!config.llm.apiKey) missing.push('llm.api_key (check pass store)');
  if (!config.telegram.botToken) missing.push('telegram.bot_token (check pass store)');
  if (!config.telegram.chatId) missing.push('telegram.chat_id');

  if (missing.length > 0) {
    throw new Error(`Missing required config values:\n  ${missing.join('\n  ')}`);
  }

  return config;
}
