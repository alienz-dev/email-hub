import OpenAI from 'openai';
import { logger } from '../lib/logger.js';
import type { Email, Classification, SecurityFlags, LlmConfig, Rule } from '../types.js';

function buildPrompt(emails: Email[], securityFlags: SecurityFlags[], rules: Rule[]): string {
  const emailBlocks = emails.map((email, i) => {
    const body = email.textBody.slice(0, 500);
    const flags = securityFlags[i];
    const flagStr = flags?.phishingIndicators.length
      ? ` [FLAGS: ${flags.phishingIndicators.join(', ')}]`
      : '';

    return `${i + 1}. From: ${email.from.address} | Subject: ${email.subject}${flagStr}\nBody: ${body}`;
  }).join('\n\n');

  const ruleStr = rules.length
    ? `\nRules: ${rules.map(r => JSON.stringify(r)).join(', ')}`
    : '';

  return `Classify these emails. Return a JSON array with one object per email:
Schema: {"category":"urgent|action_required|fyi|newsletter|notification|spam","urgency":"critical|high|medium|low","summary":"1 sentence","action_items":[],"key_dates":[],"key_amounts":[],"suggested_action":"reply|archive|flag|forward|schedule","rationale":"why","red_flags":[]}
${ruleStr}

${emailBlocks}`;
}

function applyRules(email: Email, rules: Rule[]): Classification | null {
  for (const rule of rules) {
    if (rule.sender && matchPattern(email.from.address, rule.sender)) {
      return {
        category: rule.category || 'fyi',
        urgency: rule.urgency || 'medium',
        summary: `Matched rule: sender ${rule.sender}`,
        actionItems: [],
        keyDates: [],
        keyAmounts: [],
        suggestedAction: 'archive',
        rationale: `Matched sender rule: ${rule.sender}`,
        redFlags: [],
      };
    }
    if (rule.senderDomain && email.from.address.endsWith(`@${rule.senderDomain}`)) {
      return {
        category: rule.category || 'fyi',
        urgency: rule.urgency || 'medium',
        summary: `Matched rule: domain ${rule.senderDomain}`,
        actionItems: [],
        keyDates: [],
        keyAmounts: [],
        suggestedAction: 'archive',
        rationale: `Matched domain rule: ${rule.senderDomain}`,
        redFlags: [],
      };
    }
    if (rule.subjectContains && email.subject.toLowerCase().includes(rule.subjectContains.toLowerCase())) {
      return {
        category: rule.category || 'fyi',
        urgency: rule.urgency || 'medium',
        summary: `Matched rule: subject contains "${rule.subjectContains}"`,
        actionItems: [],
        keyDates: [],
        keyAmounts: [],
        suggestedAction: 'archive',
        rationale: `Matched subject rule: ${rule.subjectContains}`,
        redFlags: [],
      };
    }
  }
  return null;
}

function matchPattern(value: string, pattern: string): boolean {
  if (pattern.startsWith('*')) {
    return value.endsWith(pattern.slice(1));
  }
  if (pattern.endsWith('*')) {
    return value.startsWith(pattern.slice(0, -1));
  }
  return value === pattern;
}

const DEFAULT_CLASSIFICATION: Classification = {
  category: 'fyi',
  urgency: 'medium',
  summary: 'Classification failed',
  actionItems: [],
  keyDates: [],
  keyAmounts: [],
  suggestedAction: 'archive',
  rationale: 'LLM call failed',
  redFlags: [],
};

export class Classifier {
  private client: OpenAI;
  private config: LlmConfig;
  private rules: Rule[];

  constructor(config: LlmConfig, rules: Rule[] = []) {
    this.config = config;
    this.rules = rules;
    this.client = new OpenAI({
      apiKey: config.apiKey,
      baseURL: config.baseUrl,
      timeout: 60000,
      maxRetries: 2,
    });
  }

  async classify(emails: Email[], securityFlags: SecurityFlags[]): Promise<Classification[]> {
    // First, apply deterministic rules
    const results: (Classification | null)[] = emails.map(e => applyRules(e, this.rules));

    // Find emails that need LLM classification
    const needsLLM = results.map((r, i) => r === null ? i : -1).filter(i => i >= 0);

    if (needsLLM.length === 0) return results as Classification[];

    // Batch LLM calls (max 5 per call for faster response)
    const BATCH_SIZE = 5;
    for (let i = 0; i < needsLLM.length; i += BATCH_SIZE) {
      const batch = needsLLM.slice(i, i + BATCH_SIZE);
      const batchEmails = batch.map(idx => emails[idx]);
      const batchFlags = batch.map(idx => securityFlags[idx]);

      try {
        const prompt = buildPrompt(batchEmails, batchFlags, this.rules);
        logger.info('Calling LLM API', { batchSize: batch.length, model: this.config.model });

        const ac = new AbortController();
        const timeout = setTimeout(() => ac.abort(), 60000);

        const response = await this.client.chat.completions.create({
          model: this.config.model,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0.1,
          max_tokens: 2000,
          stream: false,
        }, { signal: ac.signal });

        clearTimeout(timeout);
        logger.info('LLM response received');

        const content = response.choices[0]?.message?.content || '';
        const classifications = parseClassifications(content, batch.length);

        for (let j = 0; j < batch.length; j++) {
          results[batch[j]] = classifications[j];
        }
      } catch (err) {
        logger.error('LLM classification failed', { error: err instanceof Error ? err.message : String(err) });
        for (const idx of batch) {
          results[idx] = { ...DEFAULT_CLASSIFICATION };
        }
      }
    }

    return results as Classification[];
  }
}

function parseClassifications(raw: string, expectedCount: number): Classification[] {
  try {
    // Strip markdown code fences if present
    let cleaned = raw.replace(/```json\s*/g, '').replace(/```\s*/g, '').trim();

    // Try to find JSON array in the response
    const jsonMatch = cleaned.match(/\[[\s\S]*\]/);
    if (!jsonMatch) throw new Error('No JSON array found');

    let jsonStr = jsonMatch[0];

    // Try to fix incomplete JSON by closing any open brackets
    const openBrackets = (jsonStr.match(/\[/g) || []).length;
    const closeBrackets = (jsonStr.match(/\]/g) || []).length;
    const openBraces = (jsonStr.match(/\{/g) || []).length;
    const closeBraces = (jsonStr.match(/\}/g) || []).length;

    // Close any incomplete objects
    for (let i = 0; i < openBraces - closeBraces; i++) {
      jsonStr += '}';
    }
    // Close the array if needed
    for (let i = 0; i < openBrackets - closeBrackets; i++) {
      jsonStr += ']';
    }

    const parsed = JSON.parse(jsonStr) as any[];
    return parsed.map(item => ({
      category: item.category || 'fyi',
      urgency: item.urgency || 'medium',
      summary: item.summary || 'No summary',
      actionItems: item.action_items || [],
      keyDates: item.key_dates || [],
      keyAmounts: item.key_amounts || [],
      suggestedAction: item.suggested_action || 'archive',
      rationale: item.rationale || '',
      redFlags: item.red_flags || [],
    }));
  } catch (err) {
    logger.error('Failed to parse classifications', { error: err instanceof Error ? err.message : String(err) });
    // Fallback: try to extract individual JSON objects
    const objects = raw.match(/\{[^{}]*\}/g);
    if (objects && objects.length > 0) {
      return objects.slice(0, expectedCount).map(obj => {
        try {
          const item = JSON.parse(obj);
          return {
            category: item.category || 'fyi',
            urgency: item.urgency || 'medium',
            summary: item.summary || 'No summary',
            actionItems: item.action_items || [],
            keyDates: item.key_dates || [],
            keyAmounts: item.key_amounts || [],
            suggestedAction: item.suggested_action || 'archive',
            rationale: item.rationale || '',
            redFlags: item.red_flags || [],
          };
        } catch {
          return { ...DEFAULT_CLASSIFICATION };
        }
      });
    }
    return Array(expectedCount).fill(null).map(() => ({ ...DEFAULT_CLASSIFICATION }));
  }
}
