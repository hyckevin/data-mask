import { CATEGORY_META } from './types';
import type { EntityCategory, EntityEntry, MoneyScaleConfig, RawDetection, TextSpan } from './types';

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function indexToLetterCode(n: number): string {
  // 0 -> A, 25 -> Z, 26 -> AA
  let idx = n;
  let code = '';
  while (idx >= 0) {
    code = LETTERS[idx % 26] + code;
    idx = Math.floor(idx / 26) - 1;
  }
  return code;
}

/** Generate next deterministic non-colliding placeholder for a category (or custom prefix like 日期) */
export function nextPlaceholder(
  category: EntityCategory,
  existing: EntityEntry[],
  customPrefix?: string
): string {
  const used = new Set(existing.map((e) => e.placeholder));
  const prefix = customPrefix || CATEGORY_META[category].tokenPrefix;
  const useLetters = !customPrefix && (category === 'org' || category === 'person' || category === 'proj');
  for (let i = 0; i < 1000; i++) {
    const suffix = useLetters ? indexToLetterCode(i) : String(i + 1);
    const candidate = `【${prefix}${suffix}】`;
    if (!used.has(candidate)) return candidate;
  }
  return `【${prefix}${Date.now().toString(36)}】`;
}

export const CALENDAR_DATE_RE =
  /^(?:19|20)\d{2}\s*年\s*(?:0?[1-9]|1[0-2])\s*月\s*(?:0?[1-9]|[12]\d|3[01])\s*日$|^(?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01])$/;

/** Parse numeric part of a Chinese/English money string */
export interface ParsedMoney {
  prefix: string;
  numberStr: string;
  value: number;
  suffix: string;
  hasCommas: boolean;
  decimals: number;
}

export function parseMoneyString(raw: string): ParsedMoney | null {
  const m = raw.match(/^([^0-9-]*)(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)(.*)$/);
  if (!m) return null;
  const [, prefix, numberStr, suffix] = m;
  const cleanNum = numberStr.replace(/,/g, '');
  const value = Number(cleanNum);
  if (!Number.isFinite(value) || value === 0) return null;
  const dotIdx = cleanNum.indexOf('.');
  return {
    prefix,
    numberStr,
    value,
    suffix,
    hasCommas: numberStr.includes(','),
    decimals: dotIdx === -1 ? 0 : cleanNum.length - dotIdx - 1,
  };
}

function formatScaledNumber(value: number, hasCommas: boolean, originalDecimals: number): string {
  // Keep neat precision: if result is close to integer and original had no decimals, round to integer or 2 decimals
  const isNearInt = Math.abs(value - Math.round(value)) < 1e-4;
  const dec = isNearInt && originalDecimals === 0 ? 0 : Math.max(originalDecimals, isNearInt ? 0 : 2);
  const fixed = value.toFixed(Math.min(dec, 2)).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  if (!hasCommas) return fixed;
  const [intPart, fracPart] = fixed.split('.');
  const withCommas = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fracPart !== undefined ? `${withCommas}.${fracPart}` : withCommas;
}

/** Proportionally scale a financial amount string by factor while preserving currency & unit */
export function scaleMoneyText(raw: string, factor: number): string {
  const parsed = parseMoneyString(raw);
  if (!parsed || !Number.isFinite(factor) || factor <= 0) return raw;
  const scaled = parsed.value * factor;
  return `${parsed.prefix}${formatScaledNumber(scaled, parsed.hasCommas, parsed.decimals)}${parsed.suffix}`;
}

/** Invert proportional scaling on a scaled amount string */
export function unscaleMoneyText(scaledRaw: string, factor: number): string {
  const parsed = parseMoneyString(scaledRaw);
  if (!parsed || !Number.isFinite(factor) || factor <= 0) return scaledRaw;
  const original = parsed.value / factor;
  return `${parsed.prefix}${formatScaledNumber(original, parsed.hasCommas, parsed.decimals)}${parsed.suffix}`;
}

/** Create a random-ish safe local scaling factor (between 1.25 and 2.85, 2 decimals, never 1.00) */
export function generateSafeScaleFactor(): number {
  const candidates = [1.35, 1.45, 1.5, 1.65, 1.75, 1.85, 2.15, 2.25, 2.4, 2.65];
  return candidates[Math.floor(Math.random() * candidates.length)];
}

/** Normalize full-width / half-width brackets & whitespace when comparing org aliases */
function normalizeOrgKey(s: string): string {
  return s.replace(/（/g, '(').replace(/）/g, ')').replace(/\s+/g, '');
}

/**
 * Sync raw detections into the project's stateful entity registry.
 * Existing entities (canonical or aliases) are reused so numbering never drifts across documents!
 */
export function syncDetectionsToEntities(
  detections: RawDetection[],
  existingEntities: EntityEntry[]
): EntityEntry[] {
  const next = existingEntities.map((e) => ({ ...e, aliases: [...e.aliases] }));

  // Build lookup: normalized term -> entity index
  const termToIdx = new Map<string, number>();
  next.forEach((ent, i) => {
    termToIdx.set(ent.canonical, i);
    for (const al of ent.aliases) {
      termToIdx.set(al, i);
    }
  });

  for (const det of detections) {
    const term = det.text.trim();
    if (!term) continue;
    if (termToIdx.has(term)) continue;

    // Auto-alias heuristic for orgs:
    // 1) Full-width vs half-width parens match (e.g. XX合伙企业(有限合伙) vs XX合伙企业（有限合伙）)
    // 2) Short prefix/brand match (e.g. 星海智造 vs 星海智造科技有限公司, 顺金泰投资公司 vs 深圳市顺金泰投资发展有限公司)
    if (det.category === 'org' && term.length >= 3) {
      const normTerm = normalizeOrgKey(term);
      const termBrand = normTerm.replace(/(?:有限公司|股份有限公司|投资发展有限公司|投资管理有限公司|投资公司|管理公司|公司|合伙企业(?:\(.*?\))?)$/, '');
      const parentIdx = next.findIndex((e) => {
        if (e.category !== 'org') return false;
        const normCanon = normalizeOrgKey(e.canonical);
        if (normCanon === normTerm) return true;
        if (normCanon.startsWith(normTerm) || normTerm.startsWith(normCanon)) return true;
        if (termBrand.length >= 2 && normCanon.includes(termBrand)) return true;
        const canonBrand = normCanon.replace(/(?:有限公司|股份有限公司|投资发展有限公司|投资管理有限公司|投资公司|管理公司|公司|合伙企业(?:\(.*?\))?)$/, '');
        if (canonBrand.length >= 2 && normTerm.includes(canonBrand)) return true;
        return false;
      });
      if (parentIdx !== -1) {
        const target = next[parentIdx];
        if (term.length > target.canonical.length) {
          if (!target.aliases.includes(target.canonical)) {
            target.aliases.push(target.canonical);
          }
          target.canonical = term;
        } else if (!target.aliases.includes(term) && term !== target.canonical) {
          target.aliases.push(term);
        }
        termToIdx.set(term, parentIdx);
        continue;
      }
    }

    const parsedMoney = det.category === 'money' ? parseMoneyString(term) : null;
    const isDateTerm = det.category === 'contact' && CALENDAR_DATE_RE.test(term);
    const entry: EntityEntry = {
      id: `ent_${Math.random().toString(36).slice(2, 10)}`,
      category: det.category,
      canonical: term,
      aliases: [],
      placeholder: nextPlaceholder(det.category, next, isDateTerm ? '日期' : undefined),
      enabled: true,
      source: det.source,
      numericValue: parsedMoney?.value,
    };
    termToIdx.set(term, next.length);
    next.push(entry);
  }

  return next;
}

/** Merge one or more source entities into a target entity as aliases (unified placeholder) */
export function mergeEntities(
  entities: EntityEntry[],
  targetId: string,
  sourceIds: string[]
): EntityEntry[] {
  const target = entities.find((e) => e.id === targetId);
  if (!target) return entities;
  const sourceSet = new Set(sourceIds.filter((id) => id !== targetId));
  if (sourceSet.size === 0) return entities;

  const collectedAliases = new Set<string>(target.aliases);
  for (const ent of entities) {
    if (!sourceSet.has(ent.id)) continue;
    if (ent.canonical !== target.canonical) collectedAliases.add(ent.canonical);
    for (const al of ent.aliases) {
      if (al !== target.canonical) collectedAliases.add(al);
    }
  }

  return entities
    .filter((e) => !sourceSet.has(e.id))
    .map((e) =>
      e.id === targetId
        ? {
            ...e,
            aliases: [...collectedAliases],
          }
        : e
    );
}

/** Resolve all enabled entities against text (longest-match-first, non-overlapping) */
export function buildMaskedSpans(
  text: string,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig
): TextSpan[] {
  if (!text) return [];
  const enabled = entities.filter((e) => e.enabled);
  if (enabled.length === 0) return [];

  const termPairs: Array<{ term: string; entity: EntityEntry }> = [];
  for (const ent of enabled) {
    const terms = [ent.canonical, ...ent.aliases].filter((t) => t.trim().length > 0);
    for (const term of terms) {
      termPairs.push({ term, entity: ent });
    }
  }

  // Sort longest match first so full company names win over short aliases
  termPairs.sort((a, b) => b.term.length - a.term.length);

  const rawSpans: TextSpan[] = [];
  for (const { term, entity } of termPairs) {
    let idx = 0;
    while ((idx = text.indexOf(term, idx)) !== -1) {
      const replacement =
        entity.category === 'money' && moneyScale.enabled && parseMoneyString(term)
          ? scaleMoneyText(term, moneyScale.factor)
          : entity.placeholder;
      rawSpans.push({
        start: idx,
        end: idx + term.length,
        text: term,
        category: entity.category,
        entityId: entity.id,
        placeholder: entity.placeholder,
        source: entity.source,
        replacement,
      });
      idx += term.length;
    }
  }

  // Greedily pick longest non-overlapping spans
  rawSpans.sort((a, b) => {
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return a.start - b.start;
  });

  const accepted: TextSpan[] = [];
  for (const sp of rawSpans) {
    if (!accepted.some((ex) => !(sp.end <= ex.start || sp.start >= ex.end))) {
      accepted.push(sp);
    }
  }

  return accepted.sort((a, b) => a.start - b.start);
}

export const DEFAULT_ANTI_DRIFT_TEMPLATE = [
  '【脱敏指令 · 请务必遵守】',
  '以下内容中的全角方括号代号代表真实商业实体，请原样保留（不要删除【】、不要加空格、不要翻译或改写顺序）{{金额说明}}。',
  '{{代号清单}}',
  '---',
].join('\n');

/** Build anti-drift LLM prompt instruction header (scoped to actually-used tokens when provided) */
export function buildAntiDriftHeader(
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  usedEntityIds?: Set<string>,
  customTemplate?: string
): string {
  const activeTokens = entities
    .filter(
      (e) =>
        e.enabled &&
        (!usedEntityIds || usedEntityIds.has(e.id)) &&
        !(e.category === 'money' && moneyScale.enabled && parseMoneyString(e.canonical))
    )
    .map((e) => e.placeholder);
  const uniqueTokens = [...new Set(activeTokens)].slice(0, 18);
  const tokenLine =
    uniqueTokens.length > 0 ? `代号清单：${uniqueTokens.join('、')}` : '代号格式：全角【】包裹';
  const moneyNote = moneyScale.enabled
    ? '；文中金额已按固定比例缩放，可直接参与占比与同比计算，请保留原币种和单位格式'
    : '';

  const tpl = customTemplate?.trim() ? customTemplate.trim() : DEFAULT_ANTI_DRIFT_TEMPLATE;
  const rendered = tpl
    .replace(/\{\{代号清单\}\}/g, tokenLine)
    .replace(/\{\{金额说明\}\}/g, moneyNote);

  return `${rendered}\n\n`;
}

/** Apply masking to plain text and optionally prepend anti-drift header */
export function maskText(
  text: string,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  options: { includeHeader?: boolean; headerTemplate?: string } = {}
): { maskedText: string; spans: TextSpan[] } {
  const spans = buildMaskedSpans(text, entities, moneyScale);
  let out = '';
  let cursor = 0;
  for (const sp of spans) {
    out += text.slice(cursor, sp.start) + sp.replacement;
    cursor = sp.end;
  }
  out += text.slice(cursor);

  const usedIds = new Set(spans.map((s) => s.entityId));
  const maskedText = options.includeHeader
    ? buildAntiDriftHeader(entities, moneyScale, usedIds, options.headerTemplate) + out
    : out;

  return { maskedText, spans };
}

/** Count occurrences per entity in current text */
export function countEntityOccurrences(spans: TextSpan[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const sp of spans) {
    counts[sp.entityId] = (counts[sp.entityId] || 0) + 1;
  }
  return counts;
}
