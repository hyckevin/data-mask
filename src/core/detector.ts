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

/**
 * Leading role phrases, prepositions & legal clause connectors that must NEVER be swallowed into a company name.
 * Ordered longest-first for greedy clean trimming.
 */
const ORG_LEAD_CUTTERS = [
  '唯一执行事务合伙人',
  '唯一普通合伙人',
  '执行事务合伙人',
  '普通合伙人',
  '有限合伙人',
  '基金管理人',
  '基金托管人',
  '资产管理人',
  '法定代表人',
  '本协议由',
  '本合同由',
  '定向投资于',
  '共同投资于',
  '关于向',
  '关于与',
  '关于对',
  '投资于',
  '甲方为',
  '乙方为',
  '丙方为',
  '丁方为',
  '标的公司',
  '目标公司',
  '关联公司',
  '母公司',
  '子公司',
  '合作方',
  '供应商',
  '托管人',
  '监管人',
  '管理人',
  '担保人',
  '借款人',
  '出借人',
  '转让方',
  '受让方',
  '投资方',
  '融资方',
  '发行人',
  '承销人',
  '甲方',
  '乙方',
  '丙方',
  '丁方',
  '客户',
  '是指',
  '系指',
  '拟向',
  '拟与',
  '拟对',
  '来自于',
  '来自',
  '坐落于',
  '位于',
  '设于',
  '隶属于',
  '属于',
  '委托给',
  '委托',
  '聘请',
  '通过',
  '借助',
  '授予',
  '联合',
  '协同',
  '代表',
  '关于',
  '认缴',
  '实缴',
  '设立',
  '成立',
  '发起',
  '签署',
  '签订',
  '本协议',
  '本合同',
  '由',
  '向',
  '与',
  '和',
  '及',
  '对',
  '于',
  '给',
  '在',
  '将',
  '把',
  '被',
  '为',
  '致',
  '从',
  '经',
  '系',
  '即',
  '指',
  '拟',
  '含',
  '就',
  '的',
  '之',
];

const ORG_GENERIC_BLACKLIST = new Set([
  '有限公司',
  '有限责任公司',
  '股份有限公司',
  '科技有限公司',
  '集团有限公司',
  '投资有限公司',
  '投资管理有限公司',
  '管理有限公司',
  '合伙企业',
  '有限合伙企业',
  '普通合伙企业',
  '有限合伙',
  '普通合伙',
  '投资合伙企业',
  '投资中心',
  '管理中心',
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
  '会计师事务所',
  '律师事务所',
  '研究院',
  '注册资本',
  '实收资本',
  '社会资本',
  '国有资本',
  '产业资本',
  '金融资本',
  '风险资本',
  '民营资本',
  '外来资本',
  '自有资本',
  '核心资本',
  '一级资本',
  '二级资本',
  '专项基金',
  '引导基金',
  '产业基金',
  '私募基金',
  '公募基金',
  '社保基金',
  '养老基金',
  '母基金',
  '子基金',
  '股权基金',
  '对冲基金',
  '货币基金',
  '债券基金',
  '指数基金',
  '总行营业部',
  '分行营业部',
  '支行营业部',
]);

const ORG_STEM_GENERIC_BLACKLIST = new Set([
  '科技',
  '投资',
  '资本',
  '集团',
  '中国',
  '北京',
  '上海',
  '深圳',
  '广州',
  '杭州',
  '国际',
  '全球',
  '核心',
  '数字',
  '智能',
  '未来',
  '创新',
  '东方',
  '南方',
  '北方',
  '西方',
  '联合',
  '综合',
  '商业',
  '金融',
  '发展',
  '建设',
  '管理',
  '咨询',
  '服务',
  '信息',
  '网络',
  '电子',
  '生物',
  '能源',
  '新能源',
  '医疗',
  '文化',
  '传媒',
  '实业',
  '贸易',
  '控股',
  '资产',
  '基金',
  '证券',
  '银行',
]);

/** Boilerplate legal clause fragments that indicate descriptive text, NOT a real entity name */
const ORG_BOILERPLATE_RE =
  /(?:注册成立|有效存续|依法设立|合法存续|依法成立|参与选择|承办|审计业务|合伙事务|符合条件|任何|其他|上述|前述|下述|相关|有关|各类|所有|全部|以下|以上|协议|合同|条款|规定|办法|法律|法规|之规定|所列|之一|或者|以及|并且|但是|如果|除非|应当|可以|不得|已经|尚未|或)/;

const ADDRESS_LEAD_RE =
  /^(?:(?:公司|总部|办公地址|注册地址|住所地|联系地址|通信地址|通讯地址|送达地址|住址|地址)?(?:位于|坐落于|设于|地处)|住所地|注册地址|办公地址|联系地址|通信地址|通讯地址|送达地址|住址|地址|来自)[：:为是\s]*/;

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
  '合伙人',
  '管理人',
  '托管人',
  '监管人',
  '本公司',
  '甲方',
  '乙方',
  '丙方',
  '下列',
  '各方',
  '双方',
  '三方',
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
  '本协议',
  '本合同',
]);

/** Clean an organization candidate by cutting leading clause numbers, unmatched parens, prepositions & legal roles */
export function cleanOrgCandidate(raw: string): { trimmed: string; leadOffset: number } {
  let s = raw;
  let offset = 0;

  // 1. Cut after any unmatched closing parenthesis/bracket/quote (e.g. "有限合伙)的唯一普通合伙人北京安盛...")
  const closingIdx = (() => {
    let depth = 0;
    let lastUnmatched = -1;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '(' || ch === '（') depth++;
      else if (ch === ')' || ch === '）') {
        if (depth === 0) lastUnmatched = i;
        else depth--;
      }
    }
    return lastUnmatched;
  })();
  if (closingIdx !== -1 && s.length - closingIdx - 1 >= 4) {
    s = s.slice(closingIdx + 1);
    offset += closingIdx + 1;
  }

  // 2. Iteratively trim clause numbers, punctuation, internal separators & legal role prefixes
  let changed = true;
  while (changed) {
    changed = false;

    // Leading digits / clause numbers / punctuation
    const numLead = s.match(/^(?:\d+(?:\.\d+)*|[（(《「“"【：:、，,\s])+/);
    if (numLead && s.length - numLead[0].length >= 4) {
      s = s.slice(numLead[0].length);
      offset += numLead[0].length;
      changed = true;
      continue;
    }

    // Internal hard punctuation (except matched parentheses at end like (有限合伙))
    const punctIdx = s.search(/[：:、，,。；;《》「」“”"\s]/);
    if (punctIdx !== -1 && s.length - punctIdx - 1 >= 4) {
      s = s.slice(punctIdx + 1);
      offset += punctIdx + 1;
      changed = true;
      continue;
    }

    // Internal "和" / "与" / "及" / "的" / "由" / "在" / "向" / "于" / "指" preceded by a non-org clause (e.g. "红杉资本在招商银行...")
    const internalCut = s.match(
      /^.{1,16}?(?:唯一执行事务合伙人|唯一普通合伙人|执行事务合伙人|普通合伙人|有限合伙人|本协议由|本合同由|决定共同投资设立|共同投资设立|投资设立|决定设立|定向投资于|投资于|来自于|来自|坐落于|位于|隶属于|属于|聘请|是指|系指|设立|[和与及由的在向对于给从])/
    );
    if (internalCut && s.length - internalCut[0].length >= 4) {
      const tail = s.slice(internalCut[0].length);
      if (!ORG_GENERIC_BLACKLIST.has(tail)) {
        s = tail;
        offset += internalCut[0].length;
        changed = true;
        continue;
      }
    }

    // Leading stop words & roles
    for (const p of ORG_LEAD_CUTTERS) {
      if (s.startsWith(p) && s.length - p.length >= 4) {
        const tail = s.slice(p.length);
        if (!ORG_GENERIC_BLACKLIST.has(tail)) {
          s = tail;
          offset += p.length;
          changed = true;
          break;
        }
      }
    }
  }

  // 3. Reject if unmatched open paren remains at start
  const openCount = (s.match(/[（(]/g) || []).length;
  const closeCount = (s.match(/[）)]/g) || []).length;
  if (openCount > closeCount) {
    const firstOpen = s.search(/[（(]/);
    if (firstOpen !== -1 && s.length - firstOpen - 1 >= 4) {
      s = s.slice(firstOpen + 1);
      offset += firstOpen + 1;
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
 * 4. Chinese workplace & legal entity heuristics (companies / partnerships / project codenames / contextual names)
 */
export function detectLayer1(
  text: string,
  existingEntities: EntityEntry[] = [],
  customRules: CustomWordRule[] = [],
  options: { maskDates?: boolean } = {}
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

  // Mainland China mobile
  addRegex(/(?<!\d)(?:\+?86[-\s]?)?(1[3-9]\d{9})(?!\d)/g, 'contact', 0.98);

  // Mainland China landline
  addRegex(/(?<!\d)(0\d{2,3}-\d{7,8})(?!\d)/g, 'contact', 0.95);

  // 18-digit Chinese ID card (valid birth-date shape; checksum-valid gets 0.99, checksum-invalid still protected at 0.88 so typos/test IDs never leak)
  const idCardRe =
    /(?<!\d)([1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx])(?![\dXx])/g;
  let idm: RegExpExecArray | null;
  while ((idm = idCardRe.exec(text)) !== null) {
    const val = idm[1];
    raw.push({
      start: idm.index,
      end: idm.index + val.length,
      text: val,
      category: 'contact',
      source: 'rule',
      confidence: isValidChineseIdCard(val) ? 0.99 : 0.88,
    });
  }

  // Unified Social Credit Code (18 chars)
  addRegex(/(?<![A-Z0-9])(9[123]\d{6}[0-9A-HJ-NPQRTUWXY]{10})(?![A-Z0-9])/g, 'contact', 0.98);

  // Bank / Payment card numbers (Luhn verified; exclude numbers immediately followed by X/x to never chop 18-char IDs)
  addRegex(/(?<!\d)(\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4,7})(?![\dXx])/g, 'contact', 0.96, (m) => {
    const clean = m[1].replace(/[-\s]/g, '');
    return isValidLuhn(clean);
  });

  // IPv4 address
  addRegex(
    /(?<!\d)((?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3})(?!\d)/g,
    'contact',
    0.92
  );

  // Optional: specific calendar dates (YYYY年M月D日 / YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD)
  if (options.maskDates) {
    addRegex(
      /(?<!\d)((?:19|20)\d{2}\s*年\s*(?:0?[1-9]|1[0-2])\s*月\s*(?:0?[1-9]|[12]\d|3[01])\s*日|(?:19|20)\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01]))(?!\d)/g,
      'contact',
      0.94
    );
  }

  // 3. Financial Amounts & Currency
  addRegex(
    /(?:(?:¥|￥|RMB\s*|CNY\s*|USD\s*|\$|€|£)\s*\d{1,3}(?:,\d{3})*(?:\.\d+)?(?:\s*(?:万|亿|千|百万|元|万元|亿元|美元|港元|欧元|K|M|B))?|\d{1,3}(?:,\d{3})*(?:\.\d+)?\s*(?:万元|亿元|万美金|万美元|万港元|元人民币|万元人民币|万\b|亿\b))/g,
    'money',
    0.96,
    (m) => {
      const s = m[0].trim();
      return /[¥￥$€£]|RMB|CNY|USD|\d{2,}|\./.test(s);
    }
  );

  // 4. Chinese Workplace & Legal Heuristics
  // 4a. Companies, Limited Partnerships, Funds, Investment Centers, Law/Audit Firms, Banks, VC/PE
  const orgRe =
    /[\u4e00-\u9fa5A-Za-z0-9（）()·]{2,32}?(?:(?:投资|管理|咨询|科技|股权|基金|创业|实业|商业|资产)合伙企业(?:[（(](?:有限合伙|普通合伙|特殊普通合伙)[）)])?|合伙企业[（(](?:有限合伙|普通合伙|特殊普通合伙)[）)]|投资中心(?:[（(](?:有限合伙|普通合伙)[）)])?|管理中心(?:[（(](?:有限合伙|普通合伙)[）)])?|股权投资基金(?:[（(](?:有限合伙|普通合伙)[）)])?|投资基金(?:[（(](?:有限合伙|普通合伙)[）)])?|有限责任公司|股份有限公司|集团有限公司|科技有限公司|信息技术有限公司|咨询有限公司|投资管理有限公司|投资发展有限公司|基金管理有限公司|资产管理有限公司|商业管理有限公司|企业管理有限公司|供应链有限公司|生物科技有限公司|人工智能有限公司|半导体有限公司|新能源有限公司|网络科技有限公司|电子商务有限公司|实业有限公司|贸易有限公司|信托有限公司|有限公司|控股集团|投资集团|科技集团|研究院|律师事务所|会计师事务所|证券公司|银行(?:[\u4e00-\u9fa5]{1,10}(?:分行营业部|支行营业部|分行|支行|营业部))?)/g;

  const detectedOrgs = new Set<string>();
  let om: RegExpExecArray | null;
  while ((om = orgRe.exec(text)) !== null) {
    const { trimmed, leadOffset } = cleanOrgCandidate(om[0]);
    if (trimmed.length < 4 || ORG_GENERIC_BLACKLIST.has(trimmed)) continue;
    if (/(?:有限|普通|特殊普通)合伙企业$/.test(trimmed)) continue;
    if (ORG_BOILERPLATE_RE.test(trimmed)) continue;
    if (trimmed.includes('【') || trimmed.includes('】')) continue;
    detectedOrgs.add(trimmed);
    raw.push({
      start: om.index + leadOffset,
      end: om.index + om[0].length,
      text: trimmed,
      category: 'org',
      source: 'heuristic',
      confidence: 0.91,
    });
  }

  // 4a-extra. Short VC / PE / investment firm names (e.g. 红杉资本, 高瓴创投, 经纬中国)
  const shortOrgRe =
    /([\u4e00-\u9fa5]{2,5}(?:资本|创投|风投|基金|律所))(?![\u4e00-\u9fa5]*(?:有限公司|合伙企业|中心|市场|制度|运作|要求|规模|比例|结构|回报|收益|支出|投入|募集|管理费|托管))/g;
  let som: RegExpExecArray | null;
  while ((som = shortOrgRe.exec(text)) !== null) {
    const { trimmed, leadOffset } = cleanOrgCandidate(som[1]);
    if (trimmed.length < 4 || ORG_GENERIC_BLACKLIST.has(trimmed)) continue;
    if (ORG_BOILERPLATE_RE.test(trimmed)) continue;
    if (/^(?:注册|实收|社会|国有|产业|金融|风险|民营|外来|自有|核心|一级|二级|专项|引导|私募|公募|社保|养老|股权|对冲|货币|债券|指数|政府|财政|银行|企业|公司|项目|本|该|其)/.test(trimmed)) {
      continue;
    }
    const start = som.index + leadOffset;
    const end = som.index + som[1].length;
    const insideOrg = raw.some((r) => r.category === 'org' && start >= r.start && end <= r.end);
    if (insideOrg) continue;
    detectedOrgs.add(trimmed);
    raw.push({
      start,
      end,
      text: trimmed,
      category: 'org',
      source: 'heuristic',
      confidence: 0.87,
    });
  }

  // 4a-stem. Auto-detect core brand stems of already-detected full org names (e.g. "华星智造科技有限公司" -> "华星智造")
  for (const fullOrg of [...detectedOrgs]) {
    const stripped = fullOrg
      .replace(/^(?:中国|北京|上海|深圳|广州|杭州|苏州|南京|成都|武汉|重庆|天津|西安|浙江|江苏|广东)/, '')
      .replace(
        /(?:信息|网络|电子|生物|新能源|人工智能|半导体|投资管理|投资发展|投资|管理|咨询|科技|实业|商业|贸易|发展|工程|文化|传媒|医疗|金融|数据|智能|控股|集团)*(?:有限责任公司|股份有限公司|集团有限公司|有限公司|合伙企业(?:[（(][^）)]+[）)])?|投资中心(?:[（(][^）)]+[）)])?|律师事务所|会计师事务所|研究院)$/,
        ''
      )
      .trim();
    if (stripped.length >= 2 && stripped.length <= 6 && !ORG_STEM_GENERIC_BLACKLIST.has(stripped) && !ORG_GENERIC_BLACKLIST.has(stripped)) {
      const hits = findExactOccurrences(text, stripped);
      for (const h of hits) {
        const covered = raw.some((r) => r.category === 'org' && h.start >= r.start && h.end <= r.end);
        if (covered) continue;
        raw.push({
          start: h.start,
          end: h.end,
          text: stripped,
          category: 'org',
          source: 'heuristic',
          confidence: 0.86,
        });
      }
    }
  }

  // 4a-bis. Legal definition short names & abbreviations:
  // e.g. "1.11顺金泰投资公司，是指深圳市顺金泰投资发展有限公司" OR "星海智造科技有限公司（简称「星海智造」）"
  const defRe =
    /(?:^|[\n；;。]|(?:\d+(?:\.\d+)+))\s*([\u4e00-\u9fa5A-Za-z0-9]{2,12})[，,]\s*(?:是指|系指)\s*[《「“"]?([\u4e00-\u9fa5A-Za-z0-9（）()·]{4,36})/gm;
  let dm: RegExpExecArray | null;
  while ((dm = defRe.exec(text)) !== null) {
    const shortName = dm[1];
    const targetPhrase = dm[2];
    if (!shortName || ORG_GENERIC_BLACKLIST.has(shortName)) continue;
    if (/^(?:本协议|本合同|合伙企业|有限合伙企业|普通合伙人|有限合伙人|执行事务合伙人|合伙人|监管人|托管人|管理人|出资额|认缴|实缴)/.test(shortName)) {
      continue;
    }
    const pointsToDetectedOrg = [...detectedOrgs].some((org) => targetPhrase.startsWith(org));
    if (pointsToDetectedOrg) {
      const hits = findExactOccurrences(text, shortName);
      for (const h of hits) {
        raw.push({
          start: h.start,
          end: h.end,
          text: shortName,
          category: 'org',
          source: 'heuristic',
          confidence: 0.9,
        });
      }
    }
  }

  const abbrRe =
    /([\u4e00-\u9fa5A-Za-z0-9（）()·]{4,32})[（(]\s*(?:以下)?简称[：:\s「“"『]*([\u4e00-\u9fa5A-Za-z0-9]{2,12})[」”"』\s]*[）)]/g;
  let am: RegExpExecArray | null;
  while ((am = abbrRe.exec(text)) !== null) {
    const abbr = am[2];
    if (!abbr || ORG_GENERIC_BLACKLIST.has(abbr)) continue;
    if (/^(?:甲方|乙方|丙方|丁方|合伙企业|有限合伙|普通合伙人|有限合伙人|执行事务合伙人|本协议|本合同)$/.test(abbr)) {
      continue;
    }
    const { trimmed } = cleanOrgCandidate(am[1]);
    if (detectedOrgs.has(trimmed)) {
      const hits = findExactOccurrences(text, abbr);
      for (const h of hits) {
        raw.push({
          start: h.start,
          end: h.end,
          text: abbr,
          category: 'org',
          source: 'heuristic',
          confidence: 0.9,
        });
      }
    }
  }

  // 4b. Project codenames
  addRegex(
    /(?:项目代号|项目名称|专项代号|内部代号|代号)[为是：:\s]*[「“"『]?([\u4e00-\u9fa5A-Za-z0-9_-]{2,14})[」”"』]?/g,
    'proj',
    0.91,
    (m) => !m[1].includes('【') && !['如下', '待定', '未定', '暂无', '见下'].includes(m[1]),
    1
  );
  addRegex(
    /(?:[「『]([\u4e00-\u9fa5A-Za-z0-9]{2,10}(?:一期|二期|三期|计划|专项|工程|项目))[」』]|([\u4e00-\u9fa5]{2,5}(?:一期|二期|三期|专项))(?=[项目，。、；\s）)]|$))/g,
    'proj',
    0.85,
    (m) => {
      const v = m[1] || m[2];
      return Boolean(v && !['第一期', '第二期', '第三期', '上一期', '下一期', '本一期', '该专项'].includes(v));
    }
  );
  for (let i = raw.length - 1; i >= 0; i--) {
    const item = raw[i];
    if (item.category === 'proj' && (item.text.startsWith('「') || item.text.startsWith('『'))) {
      item.start += 1;
      item.end -= 1;
      item.text = item.text.slice(1, -1);
    }
  }

  // 4c. Contextual Chinese person names (workplace roles + contract preamble party list)
  const personContextRe =
    /(?:负责人|联系人|牵头人|对接人|审批人|签署人|经办人|法定代表人|甲方代表|乙方代表|主理人|项目经理|客户经理|创始人|总经理|副总经理|董事长|总裁|财务总监|投资总监|主办律师|经办律师|自然人|本协议由|本合同由|由)\s*[：:为是]?\s*([\u4e00-\u9fa5]{2,4}?)(?=(?:已|将|会|在|向|对|正在|负责|牵头|对接|签署|签订|提供|确认|提交|担任|主导|审核|联络|联系|共同|全权|起草|审查|主持|出席|代表|和|与|及)|[（(，。、；：\s]|$)/g;
  let pm: RegExpExecArray | null;
  while ((pm = personContextRe.exec(text)) !== null) {
    const cand = pm[1];
    if (!cand || PERSON_NON_NAMES.has(cand)) continue;
    if (!COMMON_SURNAMES.includes(cand[0])) continue;
    // Skip if candidate starts an already-detected org name
    const offsetInMatch = pm[0].lastIndexOf(cand);
    const start = pm.index + offsetInMatch;
    const end = start + cand.length;
    const insideOrg = raw.some((r) => r.category === 'org' && start >= r.start && end <= r.end);
    if (insideOrg) continue;
    raw.push({
      start,
      end,
      text: cand,
      category: 'person',
      source: 'heuristic',
      confidence: 0.88,
    });
  }

  // Surname + workplace honorific (works both at clause start and inside Chinese sentences like "请与陈总沟通" / "由李律师审查")
  const titleRe =
    /([\u4e00-\u9fa5])(总|经理|总监|主任|律师|博士|顾问|董事长|副总裁|合伙人)/g;
  const TITLE_BAD_PREV_RE =
    /[副高主客项产运财法人市销研技执董总本贵我该大小老前现联首独外内专兼特驻常代候名荣终全各多某哪每一二三四五六七八九十百千万]/;
  let tm: RegExpExecArray | null;
  while ((tm = titleRe.exec(text)) !== null) {
    const full = tm[0];
    const surname = tm[1];
    const titlePart = tm[2];
    if (!COMMON_SURNAMES.includes(surname)) continue;
    if (/^(副|高|主|客|项|产|运|财|法|人|市|销|研|技|执|董|总|本|贵|我|该|大|小|老|前|现|全|各|分|新|原)$/.test(surname)) {
      continue;
    }
    const prevChar = tm.index > 0 ? text[tm.index - 1] : '';
    if (prevChar && TITLE_BAD_PREV_RE.test(prevChar)) continue;
    // Avoid catching middle of an org name or compound word like "商业经理" / "客户总监" / "法律顾问" / "项目主任"
    if (prevChar && /[\u4e00-\u9fa5]/.test(prevChar)) {
      const safeLead = /^[由向与和及跟找请致对给同被让系为是见问告知报称派委携约经据按转抄送附的，。；：、（）()「」“”\s]$/.test(
        prevChar
      );
      if (!safeLead) continue;
    }
    const afterFull = text.slice(tm.index + full.length, tm.index + full.length + 3);
    if (
      titlePart === '总' &&
      /^(?:经理|裁|监|部|计|结|体|价|额|数|和|投资|资产|金额|成本|营收|收益|收入|利润|支出|预算|费用|股本|市值|规模|量|共|之|算|是|成|归|括|纲|则|汇|览|称|队|局|行|厂|店|院|校|站|台|管|师|工|编|统|理|督)/.test(
        afterFull
      )
    ) {
      continue;
    }
    const start = tm.index;
    const end = tm.index + full.length;
    const insideOrg = raw.some((r) => r.category === 'org' && start >= r.start && end <= r.end);
    if (insideOrg) continue;
    raw.push({
      start,
      end,
      text: full,
      category: 'person',
      source: 'heuristic',
      confidence: 0.85,
    });
  }

  // 4d. Chinese Street Addresses (strip leading "位于 / 办公地址 / 住所地" labels cleanly, allow spaces around house numbers)
  const addrRe =
    /(?:(?:(?:公司|总部|办公地址|注册地址|住所地|联系地址|地址)?(?:位于|坐落于|设于|地处)|住所地|注册地址|办公地址|联系地址|通信地址|通讯地址|送达地址|住址|地址)[：:为是\s]*)?[\u4e00-\u9fa5]{2,6}(?:省|市|自治区)[\u4e00-\u9fa5]{2,8}(?:市|区|县|新区)[\u4e00-\u9fa5A-Za-z0-9]{2,22}(?:路|街|大道|巷|弄|号|栋|座|大厦|广场|园区|花园|小区|楼|室)(?:[ \t]?[\u4e00-\u9fa5A-Za-z0-9-]{1,12}[ \t]?(?:号|栋|座|单元|层|楼|室|幢|弄|区))*/g;
  let adm: RegExpExecArray | null;
  while ((adm = addrRe.exec(text)) !== null) {
    const full = adm[0];
    let clean = full;
    let leadLen = 0;
    let trimmed = true;
    while (trimmed) {
      trimmed = false;
      const lead = clean.match(ADDRESS_LEAD_RE) || clean.match(/^(?:位于|坐落于|设于|地处|来自|在|至|到|从)[：:\s]*/);
      if (lead && lead[0].length > 0 && clean.length - lead[0].length >= 8) {
        leadLen += lead[0].length;
        clean = clean.slice(lead[0].length);
        trimmed = true;
      }
    }
    const leadingSpaces = clean.length - clean.trimStart().length;
    leadLen += leadingSpaces;
    clean = clean.trim();
    if (clean.length < 8) continue;
    raw.push({
      start: adm.index + leadLen,
      end: adm.index + leadLen + clean.length,
      text: clean,
      category: 'contact',
      source: 'rule',
      confidence: 0.9,
    });
  }

  return resolveOverlaps(raw);
}

const HONORIFIC_TITLE_SUFFIX_RE =
  /^([\u4e00-\u9fa5])(?:总|经理|总监|主任|律师|博士|顾问|董事长|副总裁|合伙人)$/;

/**
 * Find pairs of enabled person entities that share the same surname where one is a full name (e.g. 林若溪)
 * and the other is a surname+title shorthand (e.g. 林经理) so the UI can suggest a 1-click alias merge.
 */
export function findSameSurnameTitlePairs(
  entities: EntityEntry[]
): Array<{ fullPerson: EntityEntry; titlePerson: EntityEntry }> {
  const activePeople = entities.filter((e) => e.enabled && e.category === 'person');
  const titlePeople: Array<{ ent: EntityEntry; surname: string }> = [];
  const fullPeople: Array<{ ent: EntityEntry; surname: string }> = [];

  for (const ent of activePeople) {
    const m = ent.canonical.match(HONORIFIC_TITLE_SUFFIX_RE);
    if (m) {
      titlePeople.push({ ent, surname: m[1] });
    } else if (/^[\u4e00-\u9fa5]{2,4}$/.test(ent.canonical) && COMMON_SURNAMES.includes(ent.canonical[0])) {
      fullPeople.push({ ent, surname: ent.canonical[0] });
    }
  }

  const pairs: Array<{ fullPerson: EntityEntry; titlePerson: EntityEntry }> = [];
  for (const tp of titlePeople) {
    const matches = fullPeople.filter((fp) => fp.surname === tp.surname);
    // Only suggest when there is a single unambiguous full name with that surname in the current project
    if (matches.length === 1) {
      pairs.push({ fullPerson: matches[0].ent, titlePerson: tp.ent });
    }
  }
  return pairs;
}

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

const AI_NOISE_BLACKLIST = new Set([
  '数据中',
  '数据中心',
  '财务顾问',
  '联合财务顾问',
  '投委',
  '投委会',
  '闭门会',
  '会议纪要',
  '项目信息',
  '竞争格局',
  '估值模型',
  '报价方案',
  '合作模式',
  '业务骨干',
  '前业务骨干',
  '普通合伙人',
  '有限合伙人',
  '执行事务合伙人',
  '合伙企业',
  '有限合伙企业',
  '合伙人',
  '协议',
  '本协议',
  '本合同',
  '甲方',
  '乙方',
  '丙方',
  '丁方',
  '公司',
  '有限公司',
  '有限责任公司',
  '团队',
  '项目',
  '客户',
  '教授',
  '先生',
  '女士',
  '博士',
  '经理',
  '总监',
  '董事长',
  '负责人',
  '联系人',
  '中国',
  '国内',
  '海外',
  '东南亚',
  '亚洲',
  '欧洲',
  '北美',
  '北京',
  '上海',
  '深圳',
  '广州',
  '杭州',
  '香港',
  '新加坡',
]);

const ORG_TRAIL_NOISE_RE = /(?:团队|部门|人员|方面|这边|那边|内部|成员|代表|方)$/;
const PERSON_TRAIL_NOISE_RE = /(?<=[\u4e00-\u9fa5]{2})(?:已|将|会|在|向|对|与|和|说|表示|确认|同意|提出|负责|也|都|就|还|曾|刚|的)$/;

/**
 * Shared post-processing guardrail for both Fast Chinese NER and Deep Local Qwen LLM outputs.
 * Trims boundary noise, allows 2-char Chinese org short names (e.g. 高盛/腾讯/微软), and rejects boilerplate.
 */
export function cleanAiEntity(rawText: string, category: EntityCategory): string | null {
  let text = rawText.trim().replace(/^[「『“"'《（(\s]+|[」』”"'》）)\s，。；：、,.!?]+$/g, '');
  if (!text || text.length < 2 || text.length > 42) return null;
  if (text.includes('【') || text.includes('】') || /[\r\n]/.test(text)) return null;
  if (/^\d[\d,.\s%-]*$/.test(text)) return null;

  if (category === 'org') {
    const { trimmed } = cleanOrgCandidate(text);
    text = trimmed.replace(ORG_TRAIL_NOISE_RE, '').trim();
    if (text.length < 2) return null;
    if (ORG_GENERIC_BLACKLIST.has(text) || ORG_BOILERPLATE_RE.test(text)) return null;
    if (/(?:有限|普通|特殊普通)合伙企业$/.test(text)) return null;
  } else if (category === 'person') {
    text = text.replace(PERSON_TRAIL_NOISE_RE, '').trim();
    if (text.length < 2) return null;
    if (PERSON_NON_NAMES.has(text)) return null;
  } else if (category === 'contact') {
    if (text.length <= 2 && !/[@\d]/.test(text)) return null;
  }

  if (AI_NOISE_BLACKLIST.has(text)) return null;
  return text;
}

function extractStringsFromUnknown(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  const out: string[] = [];
  for (const item of val) {
    if (typeof item === 'string') {
      out.push(item);
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      for (const k of ['text', 'name', 'value', 'entity', 'word']) {
        if (typeof obj[k] === 'string') {
          out.push(obj[k] as string);
          break;
        }
      }
    }
  }
  return out;
}

/**
 * Parse structured JSON from local Qwen LLM output (tolerant of truncated JSON / nested objects)
 * and strictly verify every candidate against the exact source chunk text (Zero-Hallucination Guardrail).
 */
export function extractValidatedLlmDetections(
  chunk: string,
  chunkOffset: number,
  rawLlmOutput: string
): RawDetection[] {
  if (!rawLlmOutput || !chunk) return [];

  const fenceMatch = rawLlmOutput.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidateStr = fenceMatch ? fenceMatch[1] : rawLlmOutput;
  const firstBrace = candidateStr.indexOf('{');
  if (firstBrace === -1) return [];
  const fullFromBrace = candidateStr.slice(firstBrace);
  const lastBrace = fullFromBrace.lastIndexOf('}');
  const jsonSlice = lastBrace > 0 ? fullFromBrace.slice(0, lastBrace + 1) : fullFromBrace;

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(jsonSlice) as Record<string, unknown>;
  } catch {
    try {
      const repaired = jsonSlice.replace(/,\s*([}\]])/g, '$1');
      parsed = JSON.parse(repaired) as Record<string, unknown>;
    } catch {
      // Truncated JSON recovery over the FULL string from first `{`
      parsed = {};
      const arrRe = /"([^"]+)"\s*:\s*\[([^\]]*)/g;
      let am: RegExpExecArray | null;
      while ((am = arrRe.exec(fullFromBrace)) !== null) {
        const key = am[1];
        const body = am[2];
        const items: string[] = [];
        const strRe = /"((?:[^"\\]|\\.)+)"/g;
        let sm: RegExpExecArray | null;
        while ((sm = strRe.exec(body)) !== null) {
          const val = sm[1].replace(/\\"/g, '"');
          if (!['text', 'name', 'value', 'entity', 'word'].includes(val)) {
            items.push(val);
          }
        }
        if (items.length > 0) parsed[key] = items;
      }
    }
  }

  if (!parsed) return [];

  const keyMap: Array<{ keys: string[]; category: EntityCategory }> = [
    { keys: ['org', 'orgs', 'companies', 'company', 'organizations', '机构', '公司'], category: 'org' },
    { keys: ['person', 'persons', 'people', 'names', 'name', '人名'], category: 'person' },
    { keys: ['proj', 'project', 'projects', 'codenames', '项目', '项目代号'], category: 'proj' },
    { keys: ['contact', 'contacts', 'address', 'addresses', 'location', '地址', '联系方式'], category: 'contact' },
  ];

  const detections: RawDetection[] = [];
  const seen = new Set<string>();

  for (const { keys, category } of keyMap) {
    for (const k of keys) {
      const strings = extractStringsFromUnknown(parsed[k]);
      for (const item of strings) {
        const cleaned = cleanAiEntity(item, category);
        if (!cleaned) continue;
        const dedupKey = `${category}:${cleaned}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        // Zero-hallucination guardrail: candidate MUST exist verbatim in the source chunk
        const hits = findExactOccurrences(chunk, cleaned);
        if (hits.length === 0) continue;
        for (const h of hits) {
          detections.push({
            start: chunkOffset + h.start,
            end: chunkOffset + h.end,
            text: cleaned,
            category,
            source: 'ai',
            confidence: 0.92,
          });
        }
      }
    }
  }

  return resolveOverlaps(detections);
}
