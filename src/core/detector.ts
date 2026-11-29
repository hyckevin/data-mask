import type { CustomWordRule, EntityCategory, EntityEntry, RawDetection } from './types';

/** Validate 18-digit Mainland China Resident ID checksum */
export function isValidChineseIdCard(id: string): boolean {
  if (!/^[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(id)) {
    return false;
  }
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const checkMap = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += Number(id[i]) * weights[i];
  }
  return checkMap[sum % 11] === id[17].toUpperCase();
}

/** Validate payment card using Luhn algorithm */
function isValidLuhn(digits: string): boolean {
  if (!/^\d{16,19}$/.test(digits)) return false;
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}

const ORG_STOP_PREFIXES = [
  '关于向',
  '关于与',
  '关于对',
  '关于',
  '拟向',
  '拟与',
  '拟对',
  '委托',
  '授予',
  '联合',
  '协同',
  '代表',
  '甲方为',
  '乙方为',
  '丙方为',
  '甲方',
  '乙方',
  '丙方',
  '客户',
  '供应商',
  '合作方',
  '标的公司',
  '目标公司',
  '母公司',
  '子公司',
  '由',
  '向',
  '与',
  '对',
  '给',
  '在',
  '将',
  '及',
  '和',
  '为',
  '致',
  '从',
  '经',
  '系',
  '即',
  '拟',
  '含',
  '就',
];

const ORG_GENERIC_BLACKLIST = new Set([
  '有限公司',
  '有限责任公司',
  '股份有限公司',
  '科技有限公司',
  '集团有限公司',
  '集团有限公司',
  '标的公司',
  '目标公司',
  '甲方公司',
  '乙方公司',
  '关联公司',
  '控股公司',
  '母公司',
  '子公司',
  '本公司',
  '贵公司',
  '该公司',
  '我公司',
  '项目公司',
  '投资机构',
  '金融机构',
  '商业银行',
  '人民银行',
  '事务所',
  '研究院',
]);

const COMMON_SURNAMES =
  '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳酆鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣贲邓郁单杭洪包诸左石崔吉钮龚程嵇邢滑裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘钭厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰从鄂索咸籍赖卓蔺屠蒙池乔阴郁胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍郤璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公欧阳司马东方皇甫上官慕容诸葛';

const PERSON_NON_NAMES = new Set([
  '负责人',
  '联系人',
  '经办人',
  '签署人',
  '审批人',
  '申请人',
  '汇报人',
  '牵头人',
  '本公司',
  '甲方',
  '乙方',
  '总金额',
  '人民币',
  '供应商',
  '项目组',
  '核心模组',
  '工作台',
  '技术团队',
  '董事会',
  '委员会',
  '联合体',
]);

function trimOrgLead(raw: string): { trimmed: string; leadOffset: number } {
  let s = raw;
  let offset = 0;
  let changed = true;
  while (changed) {
    changed = false;
    for (const p of ORG_STOP_PREFIXES) {
      if (s.startsWith(p) && s.length - p.length >= 4) {
        s = s.slice(p.length);
        offset += p.length;
        changed = true;
        break;
      }
    }
    const colonIdx = s.search(/[：:、，,（(「【\s]/);
    if (colonIdx !== -1 && s.length - colonIdx - 1 >= 4) {
      s = s.slice(colonIdx + 1);
      offset += colonIdx + 1;
      changed = true;
    }
  }
  return { trimmed: s, leadOffset: offset };
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Run Layer 1 detection:
 * 1. Existing enabled project entities & aliases (highest priority)
 * 2. Custom user word rules
 * 3. High-precision regexes (contact / IDs / amounts)
 * 4. Chinese workplace entity heuristics (companies / project codenames / contextual names)
 */
export function detectLayer1(
  text: string,
  existingEntities: EntityEntry[] = [],
  customRules: CustomWordRule[] = []
): RawDetection[] {
  if (!text) return [];
  const raw: RawDetection[] = [];

  // 1. Existing project entities & their aliases
  const knownTerms: Array<{ term: string; category: EntityCategory; source: RawDetection['source'] }> = [];
  for (const ent of existingEntities) {
    if (!ent.enabled) continue;
    const allTerms = [ent.canonical, ...ent.aliases].filter((t) => t.trim().length > 0);
    for (const term of allTerms) {
      knownTerms.push({ term, category: ent.category, source: ent.source });
    }
  }
  for (const rule of customRules) {
    if (rule.term.trim().length > 0) {
      knownTerms.push({ term: rule.term.trim(), category: rule.category, source: 'manual' });
    }
  }

  // Sort longest first to give priority in later resolution
  knownTerms.sort((a, b) => b.term.length - a.term.length);
  for (const { term, category, source } of knownTerms) {
    let idx = 0;
    while ((idx = text.indexOf(term, idx)) !== -1) {
      raw.push({
        start: idx,
        end: idx + term.length,
        text: term,
        category,
        source,
        confidence: 1.0,
      });
      idx += term.length;
    }
  }

  // 2. High-precision structured regexes (contact / IDs)
  const addRegex = (
    re: RegExp,
    category: EntityCategory,
    confidence = 0.98,
    filter?: (match: RegExpExecArray) => boolean,
    groupIndex = 0
  ) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (filter && !filter(m)) continue;
      const val = m[groupIndex];
      if (!val) continue;
      const offsetInMatch = groupIndex === 0 ? 0 : m[0].indexOf(val);
      const start = m.index + offsetInMatch;
      raw.push({
        start,
        end: start + val.length,
        text: val,
        category,
        source: 'rule',
        confidence,
      });
    }
  };

  // Email
  addRegex(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, 'contact', 0.99);

  // Mainland China mobile (11 digits, not surrounded by digits)
  addRegex(/(?<!\d)(?:\+?86[-\s]?)?(1[3-9]\d{9})(?!\d)/g, 'contact', 0.98);

  // Mainland China landline
  addRegex(/(?<!\d)(0\d{2,3}-\d{7,8})(?!\d)/g, 'contact', 0.95);

  // 18-digit Chinese ID card (checksum validated)
  addRegex(/(?<!\d)([1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?![\dXx])/g, 'contact', 0.99, (m) =>
    isValidChineseIdCard(m[1])
  );

  // Unified Social Credit Code (18 chars, e.g., 91310000MA1K3XYZ12)
  addRegex(/(?<![A-Z0-9])(9[123]\d{6}[0-9A-HJ-NPQRTUWXY]{10})(?![A-Z0-9])/g, 'contact', 0.98);

  // Bank / Payment card numbers (16-19 digits, optional spaces/dashes, Luhn verified)
  addRegex(/(?<!\d)(\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4,7})(?!\d)/g, 'contact', 0.96, (m) => {
    const clean = m[1].replace(/[-\s]/g, '');
    return isValidLuhn(clean);
  });

  // IPv4 address (often internal server endpoints)
  addRegex(/(?<!\d)((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})(?!\d)/g, 'contact', 0.92);

  // 3. Financial Amounts & Currency
  // Match forms like: ¥1,280 万 / ￥450.5万元 / RMB 3,200,000 / USD 250,000 / $12.5M / 1,280万元 / 3.5亿元
  addRegex(
    /(?:(?:¥|￥|RMB\s*|CNY\s*|USD\s*|\$|€|£)\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s*(?:万|亿|千|百万|元|万元|亿元|美元|港元|欧元|K|M|B))?|\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:万元|亿元|万美金|万美元|万港元|元人民币|万元人民币|万\b|亿\b))/g,
    'money',
    0.96,
    (m) => {
      const s = m[0].trim();
      // Exclude trivial single digits without currency symbol like "1万" -> keep if >=2 digits or currency symbol
      return /[¥￥$€£]|RMB|CNY|USD|\d{2,}|\./.test(s);
    }
  );

  // 4. Chinese Workplace Heuristics
  // 4a. Organization / Company names with standard corporate suffixes
  const orgRe =
    /[\u4e00-\u9fa5A-Za-z0-9（）()·]{2,26}?(?:有限责任公司|股份有限公司|集团有限公司|科技有限公司|信息技术有限公司|咨询有限公司|投资管理有限公司|基金管理有限公司|资产管理有限公司|供应链有限公司|生物科技有限公司|人工智能有限公司|半导体有限公司|新能源有限公司|网络科技有限公司|电子商务有限公司|有限公司|控股集团|投资集团|科技集团|研究院|律师事务所|会计师事务所|证券公司|基金合伙企业)/g;
  let om: RegExpExecArray | null;
  while ((om = orgRe.exec(text)) !== null) {
    const { trimmed, leadOffset } = trimOrgLead(om[0]);
    if (trimmed.length < 4 || ORG_GENERIC_BLACKLIST.has(trimmed)) continue;
    // Do not include placeholder tokens like 【公司A】
    if (trimmed.includes('【') || trimmed.includes('】')) continue;
    raw.push({
      start: om.index + leadOffset,
      end: om.index + om[0].length,
      text: trimmed,
      category: 'org',
      source: 'heuristic',
      confidence: 0.9,
    });
  }

  // 4b. Project codenames
  // Explicit pattern: 项目代号/项目名称/代号/项目为 + 「...」 or word
  addRegex(
    /(?:项目代号|项目名称|专项代号|内部代号|代号)[为是：:\s]*[「“"『]?([\u4e00-\u9fa5A-Za-z0-9_-]{2,14})[」”"』]?/g,
    'proj',
    0.91,
    (m) => !m[1].includes('【') && !['如下', '待定', '未定', '暂无', '见下'].includes(m[1]),
    1
  );
  // Pattern like 「北极星二期」 / 北极星二期项目 / 昆仑专项
  addRegex(
    /(?:[「『]([\u4e00-\u9fa5A-Za-z0-9]{2,10}(?:一期|二期|三期|计划|专项|工程|项目))[」』]|([\u4e00-\u9fa5]{2,5}(?:一期|二期|三期|专项))(?=[项目，。、；\s）)]|$))/g,
    'proj',
    0.85,
    (m) => {
      const v = m[1] || m[2];
      return Boolean(v && !['第一期', '第二期', '第三期', '上一期', '下一期', '本一期', '该专项'].includes(v));
    }
  );
  // Fix group capture for second branch of proj regex above
  for (let i = raw.length - 1; i >= 0; i--) {
    const item = raw[i];
    if (item.category === 'proj' && (item.text.startsWith('「') || item.text.startsWith('『'))) {
      item.start += 1;
      item.end -= 1;
      item.text = item.text.slice(1, -1);
    }
  }

  // 4c. Contextual Chinese person names (preceded by role/lead verbs or followed by executive titles)
  const personContextRe =
    /(?:负责人|联系人|牵头人|对接人|审批人|签署人|经办人|法定代表人|甲方代表|乙方代表|主理人|项目经理|客户经理|由)\s*[：:为是]?\s*([\u4e00-\u9fa5]{2,4}?)(?=(?:负责|牵头|对接|签署|提供|确认|提交|担任|主导|审核|联络|联系|共同|全权)|[（(，。、；：\s]|$)/g;
  let pm: RegExpExecArray | null;
  while ((pm = personContextRe.exec(text)) !== null) {
    const cand = pm[1];
    if (!cand || PERSON_NON_NAMES.has(cand)) continue;
    // Check first char is a known Chinese surname (or two-char compound surname)
    if (!COMMON_SURNAMES.includes(cand[0])) continue;
    const offsetInMatch = pm[0].lastIndexOf(cand);
    raw.push({
      start: pm.index + offsetInMatch,
      end: pm.index + offsetInMatch + cand.length,
      text: cand,
      category: 'person',
      source: 'heuristic',
      confidence: 0.88,
    });
  }

  // Surname + workplace honorific (e.g. 陈总, 张经理, 李律师, 王董事, 赵总监, 周博士)
  const titleRe = /(?<![\u4e00-\u9fa5])([\u4e00-\u9fa5]{1,3})(?:总|经理|总监|主任|律师|博士|顾问|董事长|副总裁|合伙人)(?![\u4e00-\u9fa5])/g;
  let tm: RegExpExecArray | null;
  while ((tm = titleRe.exec(text)) !== null) {
    const full = tm[0];
    const namePart = tm[1];
    if (!namePart || namePart.length > 3) continue;
    if (!COMMON_SURNAMES.includes(namePart[0])) continue;
    if (/^(副|高|主|客|项|产|运|财|法|人|市|销|研|技|执|董|总|本|贵|我|该)/.test(namePart)) continue;
    raw.push({
      start: tm.index,
      end: tm.index + full.length,
      text: full,
      category: 'person',
      source: 'heuristic',
      confidence: 0.84,
    });
  }

  // 4d. Chinese Street Addresses (xx市xx区xx路xx号)
  addRegex(
    /[\u4e00-\u9fa5]{2,6}(?:省|市|自治区)[\u4e00-\u9fa5]{2,8}(?:市|区|县|新区)[\u4e00-\u9fa5A-Za-z0-9]{2,20}(?:路|街|大道|巷|弄|号|栋|座|大厦|广场|园区|楼|室)[\u4e00-\u9fa5A-Za-z0-9-]{0,12}/g,
    'contact',
    0.88
  );

  return resolveOverlaps(raw);
}

/**
 * Merge & resolve overlapping detections cleanly:
 * Priority: higher source priority (manual > rule > ai > heuristic), then longer span, then earlier start.
 */
const SOURCE_RANK: Record<RawDetection['source'], number> = {
  manual: 5,
  glossary: 4,
  rule: 3,
  ai: 2,
  heuristic: 1,
};

export function resolveOverlaps(detections: RawDetection[]): RawDetection[] {
  const valid = detections.filter(
    (d) =>
      d.start >= 0 &&
      d.end > d.start &&
      d.text.trim().length > 0 &&
      !d.text.includes('【') &&
      !d.text.includes('】')
  );

  // Deduplicate exact same start/end keeping highest rank
  const byRange = new Map<string, RawDetection>();
  for (const d of valid) {
    const key = `${d.start}:${d.end}`;
    const prev = byRange.get(key);
    if (
      !prev ||
      SOURCE_RANK[d.source] > SOURCE_RANK[prev.source] ||
      (SOURCE_RANK[d.source] === SOURCE_RANK[prev.source] && d.confidence > prev.confidence)
    ) {
      byRange.set(key, d);
    }
  }

  // Sort by: higher source rank, then longer length, then higher confidence, then earlier start
  const sorted = [...byRange.values()].sort((a, b) => {
    const rankDiff = SOURCE_RANK[b.source] - SOURCE_RANK[a.source];
    if (rankDiff !== 0) return rankDiff;
    const lenDiff = b.end - b.start - (a.end - a.start);
    if (lenDiff !== 0) return lenDiff;
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return a.start - b.start;
  });

  const accepted: RawDetection[] = [];
  for (const cand of sorted) {
    const overlaps = accepted.some((ex) => !(cand.end <= ex.start || cand.start >= ex.end));
    if (!overlaps) {
      accepted.push(cand);
    }
  }

  return accepted.sort((a, b) => a.start - b.start);
}

/**
 * Scan text for all occurrences of an exact entity term (used when user manually highlights or adds a custom word).
 */
export function findExactOccurrences(text: string, term: string): Array<{ start: number; end: number }> {
  const clean = term.trim();
  if (!clean) return [];
  const re = new RegExp(escapeRegExp(clean), 'g');
  const hits: Array<{ start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    hits.push({ start: m.index, end: m.index + clean.length });
  }
  return hits;
}
