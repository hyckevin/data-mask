import { parseMoneyString, scaleMoneyText } from './masker';
import type { EntityEntry, MoneyScaleConfig, RestoreMatch, RestoreResult } from './types';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strip our own anti-drift header if the user accidentally pasted it back from LLM output.
 */
export function stripAntiDriftHeader(text: string): string {
  return text.replace(/^【脱敏指令\s*·\s*请务必遵守】[\s\S]*?^---\s*\n+/m, '');
}

/**
 * Build fuzzy/deformed regex variants for a placeholder like `【公司A】`:
 * - Half-width brackets or spaces: `[公司A]`, `【公司 A】`, `(公司A)`, `<公司A>`, `{公司A}`
 * - Bare label with optional space: `公司 A`, `公司A`
 * - Reversed order: `A公司`, `A 公司`
 */
function buildFuzzyPatterns(placeholder: string): Array<{ re: RegExp; reason: string }> {
  const inner = placeholder.replace(/^【|】$/g, '').trim();
  if (!inner) return [];
  const patterns: Array<{ re: RegExp; reason: string }> = [];

  // Split inner into label + code (e.g. 公司 + A, 或 金额 + 1)
  const parts = inner.match(/^([\u4e00-\u9fa5]+)([A-Za-z0-9]+)$/);
  if (parts) {
    const [, label, code] = parts;
    const escL = escapeRegExp(label);
    const escC = escapeRegExp(code);

    // 1. Deformed brackets or internal spaces: [公司A], 【公司 A】, (公司 A), 「公司A」
    patterns.push({
      re: new RegExp(`[【\\[\\(\\{<「『]\\s*${escL}\\s*${escC}\\s*[】\\]\\)\\}>」』]`, 'g'),
      reason: '括号或空格被模型微调',
    });

    // 2. Bare label without brackets: 公司 A or 公司A (ensure code isn't followed by another letter/digit)
    patterns.push({
      re: new RegExp(`(?<![\\u4e00-\\u9fa5A-Za-z0-9【\\[\\(])${escL}\\s*${escC}(?![A-Za-z0-9】\\]\\)])`, 'g'),
      reason: '模型省略了【】方括号',
    });

    // 3. Reversed order: A公司 or A 公司
    patterns.push({
      re: new RegExp(`(?<![A-Za-z0-9])${escC}\\s*${escL}(?![\\u4e00-\\u9fa5A-Za-z0-9])`, 'g'),
      reason: '模型颠倒了代号语序',
    });

    // 4. Extra suffix appended inside brackets by LLM: 【公司A集团】, 【联络2号】, 【高管A先生】
    patterns.push({
      re: new RegExp(
        `[【\\[\\(\\{<「『]\\s*${escL}\\s*${escC}\\s*[\\u4e00-\\u9fa5A-Za-z0-9]{1,4}\\s*[】\\]\\)\\}>」』]`,
        'g'
      ),
      reason: '模型在代号内附加了多余尾字',
    });
  } else {
    const esc = escapeRegExp(inner);
    patterns.push({
      re: new RegExp(`[【\\[\\(\\{<「『]\\s*${esc}\\s*[】\\]\\)\\}>」』]`, 'g'),
      reason: '括号或空格被模型微调',
    });
  }

  return patterns;
}

/** Simple Levenshtein distance for short placeholder typo matching (e.g. 【联洛5】 -> 【联络5】) */
function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[n];
}

/**
 * Scan LLM output text and detect:
 * 1. Exact placeholders (`【公司A】`) -> auto-accepted
 * 2. Scaled financial amounts (when moneyScale.enabled) -> auto-accepted
 * 3. Fuzzy / deformed placeholders (`公司 A`, `[公司A]`, `A公司`) -> flagged amber for user 1-click confirmation!
 * 4. Leftover unknown `【...】` placeholders -> surfaced as warning
 */
export function analyzeRestore(
  rawInput: string,
  entities: EntityEntry[],
  moneyScale: MoneyScaleConfig,
  acceptedOverrides: Record<string, boolean> = {}
): RestoreResult {
  const input = stripAntiDriftHeader(rawInput);
  const activeEntities = entities.filter((e) => e.enabled);
  const candidates: RestoreMatch[] = [];
  let seq = 0;

  // Pass 1: Exact placeholder matches (highest priority)
  for (const ent of activeEntities) {
    const ph = ent.placeholder;
    if (!ph) continue;
    let idx = 0;
    while ((idx = input.indexOf(ph, idx)) !== -1) {
      const id = `rm_exact_${idx}_${idx + ph.length}`;
      candidates.push({
        id,
        start: idx,
        end: idx + ph.length,
        matchedText: ph,
        originalText: ent.canonical,
        entityId: ent.id,
        category: ent.category,
        placeholder: ph,
        kind: 'exact',
        accepted: acceptedOverrides[id] ?? true,
      });
      idx += ph.length;
    }
  }

  // Pass 2: Scaled money matches (exact scaled string from known money entities)
  if (moneyScale.enabled && moneyScale.factor > 0) {
    const moneyEntities = activeEntities.filter((e) => e.category === 'money');
    for (const ent of moneyEntities) {
      const allOriginals = [ent.canonical, ...ent.aliases];
      for (const orig of allOriginals) {
        if (!parseMoneyString(orig)) continue;
        const scaled = scaleMoneyText(orig, moneyScale.factor);
        if (scaled === orig) continue;
        // Also allow optional space variance between number and unit (e.g. ¥1,920万 vs ¥1,920 万)
        const compactScaled = scaled.replace(/\s+/g, '');
        const variants = [...new Set([scaled, compactScaled])];
        for (const variant of variants) {
          let idx = 0;
          while ((idx = input.indexOf(variant, idx)) !== -1) {
            const id = `rm_money_${idx}_${idx + variant.length}`;
            candidates.push({
              id,
              start: idx,
              end: idx + variant.length,
              matchedText: variant,
              originalText: orig,
              entityId: ent.id,
              category: 'money',
              placeholder: ent.placeholder,
              kind: 'money_scaled',
              accepted: acceptedOverrides[id] ?? true,
              reason: `按 ÷${moneyScale.factor} 还原等比缩放金额`,
            });
            idx += variant.length;
          }
        }
      }
    }
  }

  // Pass 3: Fuzzy deformed placeholder matches
  for (const ent of activeEntities) {
    if (!ent.placeholder) continue;
    const patterns = buildFuzzyPatterns(ent.placeholder);
    for (const { re, reason } of patterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(input)) !== null) {
        const matchedText = m[0];
        if (matchedText === ent.placeholder) continue;
        const start = m.index;
        const end = start + matchedText.length;
        const id = `rm_fuzzy_${start}_${end}_${seq++}`;
        candidates.push({
          id,
          start,
          end,
          matchedText,
          originalText: ent.canonical,
          entityId: ent.id,
          category: ent.category,
          placeholder: ent.placeholder,
          kind: 'fuzzy',
          accepted: acceptedOverrides[id] ?? false,
          reason,
        });
      }
    }
  }

  // Pass 3b: Single-character typo inside brackets with matching trailing code (e.g. 【联洛5】 vs 【联络5】)
  const bracketedRe = /[【\[]([^】\]\n]{2,14})[】\]]/g;
  let bm: RegExpExecArray | null;
  while ((bm = bracketedRe.exec(input)) !== null) {
    const start = bm.index;
    const end = start + bm[0].length;
    const rawInner = bm[1].replace(/\s+/g, '');
    const rawParts = rawInner.match(/^([\u4e00-\u9fa5]{2,6})([A-Za-z0-9]{1,3})$/);
    if (!rawParts) continue;
    const [, rawLabel, rawCode] = rawParts;
    for (const ent of activeEntities) {
      if (!ent.placeholder) continue;
      const entInner = ent.placeholder.replace(/^【|】$/g, '').trim();
      const entParts = entInner.match(/^([\u4e00-\u9fa5]{2,6})([A-Za-z0-9]{1,3})$/);
      if (!entParts) continue;
      const [, entLabel, entCode] = entParts;
      if (rawCode !== entCode) continue;
      if (rawLabel === entLabel) continue;
      if (editDistance(rawLabel, entLabel) === 1) {
        const id = `rm_fuzzy_${start}_${end}_${seq++}`;
        candidates.push({
          id,
          start,
          end,
          matchedText: bm[0],
          originalText: ent.canonical,
          entityId: ent.id,
          category: ent.category,
          placeholder: ent.placeholder,
          kind: 'fuzzy',
          accepted: acceptedOverrides[id] ?? false,
          reason: `模型疑似写错单字（接近 ${ent.placeholder}）`,
        });
        break;
      }
    }
  }

  // Resolve overlaps: exact > money_scaled > fuzzy, then longer match first
  const KIND_RANK: Record<RestoreMatch['kind'], number> = {
    exact: 3,
    money_scaled: 2,
    fuzzy: 1,
  };

  candidates.sort((a, b) => {
    const r = KIND_RANK[b.kind] - KIND_RANK[a.kind];
    if (r !== 0) return r;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    return a.start - b.start;
  });

  const acceptedMatches: RestoreMatch[] = [];
  for (const c of candidates) {
    if (!acceptedMatches.some((ex) => !(c.end <= ex.start || c.start >= ex.end))) {
      acceptedMatches.push(c);
    }
  }
  acceptedMatches.sort((a, b) => a.start - b.start);

  // Build restored text using only matches where match.accepted === true
  let restoredText = '';
  let cursor = 0;
  for (const m of acceptedMatches) {
    restoredText += input.slice(cursor, m.start) + (m.accepted ? m.originalText : m.matchedText);
    cursor = m.end;
  }
  restoredText += input.slice(cursor);

  // Detect any leftover placeholder-like tokens not resolved (including deformed suffixes or unknown codes)
  const leftoverSet = new Set<string>();
  const leftoverRe =
    /【(?:(?:公司|高管|人名|项目|金额|联络|邮箱|手机|证件|客户|机构|实体|地址|账号|日期)[^】\n]{1,10}|[\u4e00-\u9fa5]{2,4}[A-Z0-9]{1,3}[\u4e00-\u9fa5]{0,4})】/g;
  let lm: RegExpExecArray | null;
  while ((lm = leftoverRe.exec(restoredText)) !== null) {
    leftoverSet.add(lm[0]);
  }

  return {
    matches: acceptedMatches,
    restoredText,
    exactCount: acceptedMatches.filter((m) => m.kind === 'exact').length,
    fuzzyCount: acceptedMatches.filter((m) => m.kind === 'fuzzy').length,
    scaledMoneyCount: acceptedMatches.filter((m) => m.kind === 'money_scaled').length,
    leftoverTokens: [...leftoverSet],
  };
}
