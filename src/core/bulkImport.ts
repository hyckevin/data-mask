import { CALENDAR_DATE_RE, nextPlaceholder } from './masker';
import type { EntityCategory, EntityEntry, ReusableGlossaryEntry } from './types';

export interface ParsedBulkTermLine {
  canonical: string;
  aliases: string[];
  category: EntityCategory;
}

/**
 * Parse multi-line bulk sensitive term input.
 * Each line supports `全称,简称1,简称2` separated by English comma, Chinese comma, or tab.
 * Deduplicates entries by canonical name within the pasted batch and merges aliases.
 */
export function parseBulkSensitiveTerms(
  rawText: string,
  defaultCategory: EntityCategory = 'org'
): ParsedBulkTermLine[] {
  const lines = rawText.split(/\r?\n/);
  const byKey = new Map<string, ParsedBulkTermLine>();
  const order: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const tokens = trimmed
      .split(/[,，\t]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    if (tokens.length === 0) continue;

    const canonical = tokens[0];
    const aliases = tokens.slice(1).filter((a) => a !== canonical);
    const key = canonical.toLowerCase();

    const existing = byKey.get(key);
    if (existing) {
      const merged = new Set([...existing.aliases, ...aliases]);
      merged.delete(existing.canonical);
      existing.aliases = [...merged];
    } else {
      const uniqueAliases = [...new Set(aliases)];
      byKey.set(key, {
        canonical,
        aliases: uniqueAliases,
        category: defaultCategory,
      });
      order.push(key);
    }
  }

  return order.map((k) => byKey.get(k)!);
}

/**
 * Merge parsed bulk terms into an existing project entity list.
 * - Deduplicates against existing canonical names & aliases (case-insensitive)
 * - Merges new aliases onto existing matching entities without duplicating placeholders
 * - Assigns deterministic non-colliding placeholders for newly added entities
 */
export function mergeBulkTermsIntoEntities(
  existing: EntityEntry[],
  parsedLines: ParsedBulkTermLine[]
): { entities: EntityEntry[]; addedCount: number; mergedCount: number } {
  const next = existing.map((e) => ({ ...e, aliases: [...e.aliases] }));
  let addedCount = 0;
  let mergedCount = 0;

  for (const item of parsedLines) {
    const targetLower = item.canonical.toLowerCase();
    const match = next.find(
      (e) =>
        e.canonical.toLowerCase() === targetLower ||
        e.aliases.some((a) => a.toLowerCase() === targetLower)
    );
    if (match) {
      const existingLower = new Set([match.canonical.toLowerCase(), ...match.aliases.map((a) => a.toLowerCase())]);
      let addedAlias = false;
      for (const alias of [item.canonical, ...item.aliases]) {
        if (!existingLower.has(alias.toLowerCase())) {
          match.aliases.push(alias);
          existingLower.add(alias.toLowerCase());
          addedAlias = true;
        }
      }
      if (!match.enabled) match.enabled = true;
      if (addedAlias) mergedCount += 1;
      continue;
    }

    const customPrefix = CALENDAR_DATE_RE.test(item.canonical) ? '日期' : undefined;
    const entry: EntityEntry = {
      id: `ent_bulk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      category: item.category,
      canonical: item.canonical,
      aliases: [...item.aliases],
      placeholder: nextPlaceholder(item.category, next, customPrefix),
      enabled: true,
      source: 'manual',
    };
    next.push(entry);
    addedCount += 1;
  }

  return { entities: next, addedCount, mergedCount };
}

/**
 * Merge parsed bulk terms into the global cross-project reusable glossary.
 */
export function mergeBulkTermsIntoGlossary(
  glossary: ReusableGlossaryEntry[],
  parsedLines: ParsedBulkTermLine[]
): { glossary: ReusableGlossaryEntry[]; addedCount: number; mergedCount: number } {
  const next = glossary.map((g) => ({ ...g, aliases: [...g.aliases] }));
  const now = Date.now();
  let addedCount = 0;
  let mergedCount = 0;

  for (const item of parsedLines) {
    const targetLower = item.canonical.toLowerCase();
    const match = next.find(
      (g) =>
        g.canonical.toLowerCase() === targetLower ||
        g.aliases.some((a) => a.toLowerCase() === targetLower)
    );
    if (match) {
      const existingLower = new Set([match.canonical.toLowerCase(), ...match.aliases.map((a) => a.toLowerCase())]);
      let changed = false;
      for (const alias of [item.canonical, ...item.aliases]) {
        if (!existingLower.has(alias.toLowerCase())) {
          match.aliases.push(alias);
          existingLower.add(alias.toLowerCase());
          changed = true;
        }
      }
      if (changed) {
        match.updatedAt = now;
        mergedCount += 1;
      }
      continue;
    }

    next.unshift({
      id: `gl_bulk_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      category: item.category,
      canonical: item.canonical,
      aliases: [...item.aliases],
      updatedAt: now,
    });
    addedCount += 1;
  }

  return { glossary: next, addedCount, mergedCount };
}
