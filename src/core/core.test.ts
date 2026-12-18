import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { OPEN_SOURCE_ATTRIBUTIONS } from './attributions';
import {
  mergeBulkTermsIntoEntities,
  mergeBulkTermsIntoGlossary,
  parseBulkSensitiveTerms,
} from './bulkImport';
import {
  cleanAiEntity,
  detectLayer1,
  extractValidatedLlmDetections,
  findSameSurnameTitlePairs,
  isValidChineseIdCard,
} from './detector';
import { maskDocxBuffer, parseDocx, restoreDocxBuffer } from './docxProcessor';
import { importLocalFile, MAX_IMPORT_FILE_BYTES } from './fileImporter';
import {
  maskText,
  mergeEntities,
  scaleMoneyText,
  syncDetectionsToEntities,
  unscaleMoneyText,
} from './masker';
import { DM_SNAPSHOT_PROP_NAME } from './ooxmlUtils';
import { analyzeRestore, stripAntiDriftHeader } from './restorer';
import {
  applyGlossaryToProject,
  createEmptyProject,
  exportEncryptedVault,
  importEncryptedVault,
  importEncryptedVaultWithSnapshots,
  mergeEntitiesIntoGlossary,
} from './storage';
import {
  isNonScalableFormatCode,
  maskExcelSheetsToText,
  maskXlsxBuffer,
  parseXlsx,
  restoreXlsxBuffer,
  rewriteSheetReferencesInFormula,
  sanitizeExcelSheetName,
} from './xlsxProcessor';

async function buildSplitRunDocx(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:r><w:t>甲方拟向</w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>星海</w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>智造科技</w:t></w:r>
      <w:r><w:rPr><w:b/></w:rPr><w:t>有限公司</w:t></w:r>
      <w:r><w:t>支付首期款 ¥1,280 万。</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`
  );
  return zip.generateAsync({ type: 'arraybuffer' });
}

async function buildFormulaXlsx(): Promise<ArrayBuffer> {
  const zip = new JSZip();
  zip.file(
    'xl/workbook.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheets><sheet name="预算表" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></sheets>
  <calcPr calcId="123456"/>
</workbook>`
  );
  zip.file(
    'xl/sharedStrings.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3">
  <si><t>合作方</t></si>
  <si><t>星海智造科技有限公司</t></si>
  <si><t>金额（万元）</t></si>
</sst>`
  );
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="s"><v>0</v></c>
      <c r="B1" t="s"><v>2</v></c>
    </row>
    <row r="2">
      <c r="A2" t="s"><v>1</v></c>
      <c r="B2"><v>1280</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr"><is><t>星海智造</t></is></c>
      <c r="B3"><v>640</v></c>
    </row>
    <row r="4">
      <c r="A4" t="inlineStr"><is><t>合计</t></is></c>
      <c r="B4"><f>SUM(B2:B3)</f><v>1920</v></c>
    </row>
  </sheetData>
</worksheet>`
  );
  return zip.generateAsync({ type: 'arraybuffer' });
}

describe('data-mask core engine', () => {
  it('validates Chinese ID card checksums and avoids false positives', () => {
    expect(isValidChineseIdCard('11010519491231002X')).toBe(true);
    expect(isValidChineseIdCard('110105194912310021')).toBe(false);
  });

  it('detects Chinese orgs, people, projects, amounts and contacts cleanly', () => {
    const sample =
      '关于向星海智造科技有限公司采购模组，项目代号「北极星二期」，由陈明远负责，首期报价 ¥1,280 万，联系 13812345678 / chen@xinghai.example。';
    const hits = detectLayer1(sample);
    const texts = hits.map((h) => h.text);
    expect(texts).toContain('星海智造科技有限公司');
    expect(texts).toContain('北极星二期');
    expect(texts).toContain('陈明远');
    expect(texts).toContain('¥1,280 万');
    expect(texts).toContain('13812345678');
    expect(texts).toContain('chen@xinghai.example');
  });

  it('merges aliases into one placeholder and scales/unscales money reversibly', () => {
    const raw = '星海智造科技有限公司（简称星海智造）首期报价 ¥1,280 万。';
    const dets = detectLayer1(raw);
    let entities = syncDetectionsToEntities(dets, []);
    // Add short alias as separate entity then merge
    const shortDets = [
      {
        start: 14,
        end: 18,
        text: '星海智造',
        category: 'org' as const,
        source: 'manual' as const,
        confidence: 1,
      },
    ];
    entities = syncDetectionsToEntities(shortDets, entities);
    const orgs = entities.filter((e) => e.category === 'org');
    // Auto-alias should already merge prefix orgs!
    expect(orgs.length).toBe(1);
    expect(orgs[0].aliases).toContain('星海智造');

    // Explicit merge test with two unrelated orgs
    const extra = syncDetectionsToEntities(
      [
        {
          start: 0,
          end: 2,
          text: '鹅厂',
          category: 'org',
          source: 'manual',
          confidence: 1,
        },
      ],
      entities
    );
    const merged = mergeEntities(
      extra,
      orgs[0].id,
      extra.filter((e) => e.canonical === '鹅厂').map((e) => e.id)
    );
    expect(merged.find((e) => e.id === orgs[0].id)?.aliases).toContain('鹅厂');

    const { maskedText } = maskText(raw, merged, { enabled: true, factor: 1.5 });
    expect(maskedText).toContain('【公司A】（简称【公司A】）');
    expect(maskedText).toContain('¥1,920 万');
    expect(scaleMoneyText('¥1,280 万', 1.5)).toBe('¥1,920 万');
    expect(unscaleMoneyText('¥1,920 万', 1.5)).toBe('¥1,280 万');
  });

  it('restores exact tokens, inverts scaled money, and flags fuzzy deformed placeholders', () => {
    const entities = syncDetectionsToEntities(
      [
        { start: 0, end: 10, text: '星海智造科技有限公司', category: 'org', source: 'manual', confidence: 1 },
        { start: 11, end: 16, text: '北极星二期', category: 'proj', source: 'manual', confidence: 1 },
        { start: 17, end: 25, text: '¥1,280 万', category: 'money', source: 'rule', confidence: 1 },
      ],
      []
    );
    const llmReply =
      '建议与【公司A】推进 A项目，首期款 ¥1,920 万，并确认 公司 A 的付款节点，保留【公司Z】待核。';

    const res = analyzeRestore(llmReply, entities, { enabled: true, factor: 1.5 });
    expect(res.exactCount).toBe(1);
    expect(res.scaledMoneyCount).toBe(1);
    expect(res.fuzzyCount).toBe(2); // "A项目" and "公司 A"
    // Exact and scaled money auto-restored, fuzzy left pending user confirmation
    expect(res.restoredText).toContain('建议与星海智造科技有限公司推进');
    expect(res.restoredText).toContain('首期款 ¥1,280 万');
    expect(res.restoredText).toContain('公司 A');
    expect(res.leftoverTokens).toEqual(['【公司Z】']);

    // Accept fuzzy matches
    const overrides: Record<string, boolean> = {};
    for (const m of res.matches) overrides[m.id] = true;
    const confirmed = analyzeRestore(llmReply, entities, { enabled: true, factor: 1.5 }, overrides);
    expect(confirmed.restoredText).toContain('推进 北极星二期');
    expect(confirmed.restoredText).toContain('确认 星海智造科技有限公司 的付款节点');
  });

  it('preserves Word (.docx) XML formatting across split runs during mask and restore', async () => {
    const docxBuf = await buildSplitRunDocx();
    const parsed = await parseDocx(docxBuf, 'test.docx');
    expect(parsed.plainText).toContain('星海智造科技有限公司');

    const entities = syncDetectionsToEntities(detectLayer1(parsed.plainText), []);
    const { buffer: maskedBuf, replacedCount } = await maskDocxBuffer(docxBuf, entities, {
      enabled: true,
      factor: 1.5,
    });
    expect(replacedCount).toBeGreaterThanOrEqual(2);

    const maskedZip = await JSZip.loadAsync(maskedBuf);
    const maskedXml = await maskedZip.file('word/document.xml')!.async('string');
    expect(maskedXml).toContain('<w:b');
    expect(maskedXml).toContain('【公司A】');
    expect(maskedXml).toContain('¥1,920 万');
    expect(maskedXml).not.toContain('星海智造');

    const { buffer: restoredBuf, restoredCount } = await restoreDocxBuffer(maskedBuf, entities, {
      enabled: true,
      factor: 1.5,
    });
    expect(restoredCount).toBeGreaterThanOrEqual(2);
    const restoredParsed = await parseDocx(restoredBuf, 'restored.docx');
    expect(restoredParsed.plainText).toContain('星海智造科技有限公司');
    expect(restoredParsed.plainText).toContain('¥1,280 万');
  });

  it('preserves Excel (.xlsx) formulas and scales/unscales numeric cells safely', async () => {
    const xlsxBuf = await buildFormulaXlsx();
    const parsed = await parseXlsx(xlsxBuf, 'budget.xlsx');
    expect(parsed.sheets?.[0].name).toBe('预算表');
    expect(parsed.plainText).toContain('星海智造科技有限公司');

    const entities = syncDetectionsToEntities(
      [
        { start: 0, end: 10, text: '星海智造科技有限公司', category: 'org', source: 'manual', confidence: 1 },
        { start: 11, end: 15, text: '星海智造', category: 'org', source: 'manual', confidence: 1 },
      ],
      []
    );

    const { buffer: maskedBuf, replacedCount, scaledCells } = await maskXlsxBuffer(
      xlsxBuf,
      entities,
      { enabled: true, factor: 1.5 },
      true
    );
    expect(replacedCount).toBe(2);
    expect(scaledCells).toBe(2);

    const maskedZip = await JSZip.loadAsync(maskedBuf);
    const sheetXml = await maskedZip.file('xl/worksheets/sheet1.xml')!.async('string');
    const wbXml = await maskedZip.file('xl/workbook.xml')!.async('string');
    const ssXml = await maskedZip.file('xl/sharedStrings.xml')!.async('string');

    expect(ssXml).toContain('【公司A】');
    expect(sheetXml).toContain('<v>1920</v>');
    expect(sheetXml).toContain('<v>960</v>');
    expect(sheetXml).toContain('<f>SUM(B2:B3)</f>');
    expect(wbXml).toContain('fullCalcOnLoad="1"');

    const { buffer: restoredBuf, restoredCount, unscaledCells } = await restoreXlsxBuffer(
      maskedBuf,
      entities,
      { enabled: true, factor: 1.5 },
      { unscaleRawNumericCells: true }
    );
    expect(restoredCount).toBe(2);
    expect(unscaledCells).toBe(2);
    const restoredParsed = await parseXlsx(restoredBuf, 'restored.xlsx');
    expect(restoredParsed.plainText).toContain('星海智造科技有限公司');
    expect(restoredParsed.plainText).toContain('1280');
  });

  it('encrypts and decrypts project vaults using Web Crypto AES-256-GCM', async () => {
    const project = createEmptyProject('绝密并购项目');
    project.entities = syncDetectionsToEntities(
      [{ start: 0, end: 10, text: '星海智造科技有限公司', category: 'org', source: 'manual', confidence: 1 }],
      []
    );

    const exported = await exportEncryptedVault(project, 'StrongPass#2026');
    expect(exported).not.toContain('星海智造');
    expect(exported).toContain('AES-256-GCM');

    const restored = await importEncryptedVault(exported, 'StrongPass#2026');
    expect(restored.name).toBe('绝密并购项目');
    expect(restored.entities[0].canonical).toBe('星海智造科技有限公司');

    await expect(importEncryptedVault(exported, 'WrongPass')).rejects.toThrow(/解密失败/);
  });

  it('promotes project entities with aliases to global glossary and re-applies with isolated placeholders', () => {
    const projA = createEmptyProject('项目A');
    projA.entities = [
      {
        id: 'e1',
        category: 'org',
        canonical: '星海智造科技有限公司',
        aliases: ['星海智造', '星海'],
        placeholder: '【公司C】',
        enabled: true,
        source: 'manual',
      },
    ];

    const glossary = mergeEntitiesIntoGlossary([], projA.entities);
    expect(glossary).toHaveLength(1);
    expect(glossary[0].aliases).toEqual(['星海智造', '星海']);

    const projB = createEmptyProject('新项目B');
    const { project: updatedB, addedCount } = applyGlossaryToProject(projB, glossary);
    expect(addedCount).toBe(1);
    // Reuses aliases cleanly while assigning a fresh isolated placeholder 【公司A】 for Project B!
    expect(updatedB.entities[0].placeholder).toBe('【公司A】');
    expect(updatedB.entities[0].aliases).toEqual(['星海智造', '星海']);
  });

  it('cleanly parses Chinese limited partnership legal agreements without swallowing prefixes or boilerplate', () => {
    const lpa = [
      '本协议由周明远和北京云帆投资管理有限公司签署，住所地北京市海淀区中关村大街10号A座501室。',
      '1.1本协议，是指《深圳市星辰投资合伙企业(有限合伙)有限合伙协议》；',
      '1.4普通合伙人，是指深圳市星辰投资合伙企业(有限合伙)的唯一普通合伙人北京云帆投资管理有限公司；',
      '1.6执行事务合伙人，是指深圳市星辰投资合伙企业（有限合伙）的唯一执行事务合伙人北京云帆投资管理有限公司；',
      '1.11蓝鲸投资公司，是指深圳市蓝鲸投资发展有限公司；',
      '全体合伙人承诺向有限合伙企业缴付出资，决定共同投资设立深圳市星辰投资合伙企业(有限合伙)。',
      '甲方是在北京注册成立且有效存续的有限责任公司，有权参与选择承办有限合伙企业审计业务的会计师事务所。',
    ].join('\n');

    const dets = detectLayer1(lpa);
    const ents = syncDetectionsToEntities(dets, []);
    const orgs = ents.filter((e) => e.category === 'org');
    const people = ents.filter((e) => e.category === 'person');
    const contacts = ents.filter((e) => e.category === 'contact');

    // Exactly 3 distinct orgs, zero boilerplate false positives, zero prefix swallowing!
    expect(orgs.map((o) => o.canonical).sort()).toEqual([
      '北京云帆投资管理有限公司',
      '深圳市星辰投资合伙企业(有限合伙)',
      '深圳市蓝鲸投资发展有限公司',
    ]);
    // Full-width & half-width parens auto-merged as alias
    const lpEnt = orgs.find((o) => o.canonical.includes('星辰'));
    expect(lpEnt?.aliases).toContain('深圳市星辰投资合伙企业（有限合伙）');
    // Legal definition short name auto-merged as alias
    const whaleEnt = orgs.find((o) => o.canonical.includes('蓝鲸'));
    expect(whaleEnt?.aliases).toContain('蓝鲸投资公司');
    // Preamble person cleanly extracted
    expect(people.map((p) => p.canonical)).toContain('周明远');
    // Address stripped of leading "住所地"
    expect(contacts.map((c) => c.canonical)).toContain('北京市海淀区中关村大街10号A座501室');
  });

  it('handles spaced Chinese street addresses, honorific+verb names, and AI/LLM guardrails', () => {
    const sample =
      '注册地址为上海市浦东新区张江路 668 号 5 栋。本轮拟投资金额 8,500 万元，陈总已原则同意报价方案。';
    const hits = detectLayer1(sample);
    const texts = hits.map((h) => h.text);
    expect(texts).toContain('上海市浦东新区张江路 668 号 5 栋');
    expect(texts).toContain('陈总');

    // AI post-process guardrail
    expect(cleanAiEntity('高盛', 'org')).toBe('高盛');
    expect(cleanAiEntity('摩根士丹利团队', 'org')).toBe('摩根士丹利');
    expect(cleanAiEntity('陈总已', 'person')).toBe('陈总');
    expect(cleanAiEntity('数据中', 'org')).toBeNull();
    expect(cleanAiEntity('普通合伙人', 'org')).toBeNull();

    // LLM zero-hallucination verification guardrail
    const chunk = '周明轩与红杉资本、高盛讨论了「海鸥计划」，未涉及其他机构。';
    const llmOut =
      '```json\n{"org": ["红杉资本", "高盛", "摩根士丹利团队", "编造的假公司"], "person": ["周明轩", "胡编人名"], "proj": ["海鸥计划"]}\n```';
    const verified = extractValidatedLlmDetections(chunk, 100, llmOut);
    expect(verified.map((v) => v.text).sort()).toEqual(['周明轩', '海鸥计划', '红杉资本', '高盛']);
    expect(verified.every((v) => v.source === 'ai')).toBe(true);
    expect(verified.find((v) => v.text === '周明轩')?.start).toBe(100);

    // Truncated JSON & nested object recovery
    const truncOut = '{"org": [{"name": "红杉资本"}, "高盛"], "person": ["周明轩"';
    const truncVerified = extractValidatedLlmDetections(chunk, 0, truncOut);
    expect(truncVerified.map((v) => v.text).sort()).toEqual(['周明轩', '红杉资本', '高盛']);
  });

  it('P0/P1 regression: scales Excel preview text, protects 18-char X IDs, strips prepositions, filters ghost header tokens, and catches typo/suffixed restore tokens', () => {
    // 1. Excel preview scaling parity (#9)
    const excelRes = maskExcelSheetsToText(
      [
        {
          name: '预算表',
          totalRows: 3,
          totalCols: 3,
          rows: [
            ['序号', '年份', '预算金额(万)'],
            ['1', '2025', '1280'],
            ['2', '2025', '640'],
          ],
        },
      ],
      [],
      { enabled: true, factor: 1.5 },
      true
    );
    expect(excelRes.scaledCells).toBe(2);
    expect(excelRes.maskedBody).toContain('1 | 2025 | 1920');
    expect(excelRes.maskedBody).toContain('2 | 2025 | 960');
    expect(excelRes.maskedBody).not.toContain('1280');

    // 2. 18-char ID with trailing X (even synthetic checksum), preposition stripping, VC/bank/mid-sentence honorifics & org stem (#5, #6)
    const sample =
      '华星智造科技有限公司位于北京市朝阳区建国门外大街1号国贸大厦A座28层，来自金杜律师事务所的李律师审查后请与陈总沟通。华星智造与红杉资本在招商银行北京分行营业部开户，证件号31011519900512345X与11010519880715321X。';
    const hits = detectLayer1(sample);
    const texts = hits.map((h) => h.text);
    expect(texts).toContain('31011519900512345X');
    expect(texts).toContain('11010519880715321X');
    expect(texts).not.toContain('31011519900512345');
    expect(texts).toContain('北京市朝阳区建国门外大街1号国贸大厦A座28层');
    expect(texts).toContain('金杜律师事务所');
    expect(texts).toContain('红杉资本');
    expect(texts).toContain('招商银行北京分行营业部');
    expect(texts).toContain('陈总');
    expect(texts).toContain('李律师');
    expect(texts).toContain('华星智造');

    const entities = syncDetectionsToEntities(hits, []);
    const huaxing = entities.find((e) => e.canonical === '华星智造科技有限公司');
    expect(huaxing?.aliases).toContain('华星智造');

    // 3. Anti-drift header excludes 0-occurrence ghost tokens (#12)
    const { maskedText } = maskText('仅提及红杉资本。', entities, { enabled: true, factor: 1.5 }, { includeHeader: true });
    const redShan = entities.find((e) => e.canonical === '红杉资本')!;
    const jinDu = entities.find((e) => e.canonical === '金杜律师事务所')!;
    expect(maskedText).toContain(redShan.placeholder);
    expect(maskedText).not.toContain(jinDu.placeholder);

    // 4. Restore catches suffixed & single-char typo placeholders + leftover unknown tokens (#13)
    const restoreEntities = syncDetectionsToEntities(
      [
        { start: 0, end: 10, text: '华星智造科技有限公司', category: 'org', source: 'manual', confidence: 1 },
        { start: 11, end: 29, text: '31011519900512345X', category: 'contact', source: 'rule', confidence: 1 },
      ],
      []
    );
    const llmReply =
      '建议【公司A集团】核验【联络1号】及【联洛1】的身份信息，另附未知【客户X9】。';
    const restoreRes = analyzeRestore(llmReply, restoreEntities, { enabled: false, factor: 1.5 });
    expect(restoreRes.fuzzyCount).toBe(3);
    expect(restoreRes.leftoverTokens).toContain('【客户X9】');
    const allOverrides: Record<string, boolean> = {};
    for (const m of restoreRes.matches) allOverrides[m.id] = true;
    const afterAccept = analyzeRestore(llmReply, restoreEntities, { enabled: false, factor: 1.5 }, allOverrides);
    expect(afterAccept.restoredText).toContain('华星智造科技有限公司');
    expect(afterAccept.restoredText).toContain('31011519900512345X');
  });

  it('P2 regression: supports optional calendar date masking and same-surname honorific merge suggestions', () => {
    const sample = '项目将于2025年3月18日签约，2025-06-30完成交割。乙方牵头人林若溪已确认，随后由林经理跟进。';

    // Default: dates NOT masked
    const defaultHits = detectLayer1(sample);
    expect(defaultHits.map((h) => h.text)).not.toContain('2025年3月18日');

    // Opt-in maskDates: both Chinese and ISO dates detected with 【日期*】 placeholders
    const dateHits = detectLayer1(sample, [], [], { maskDates: true });
    expect(dateHits.map((h) => h.text)).toContain('2025年3月18日');
    expect(dateHits.map((h) => h.text)).toContain('2025-06-30');
    const entities = syncDetectionsToEntities(dateHits, []);
    const dateEnt = entities.find((e) => e.canonical === '2025年3月18日');
    expect(dateEnt?.placeholder).toMatch(/^【日期\d+】$/);

    // Same-surname + title suggestion finds 林若溪 + 林经理 cleanly
    const pairs = findSameSurnameTitlePairs(entities);
    expect(pairs.length).toBe(1);
    expect(pairs[0].fullPerson.canonical).toBe('林若溪');
    expect(pairs[0].titlePerson.canonical).toBe('林经理');
  });

  it('v0.7 regression: supports custom anti-drift header templates, clean restore stripping, and open-source attributions', () => {
    const entities = syncDetectionsToEntities(
      [
        { start: 0, end: 10, text: '星海智造科技有限公司', category: 'org', source: 'manual', confidence: 1 },
      ],
      []
    );
    const customTpl = '【脱敏指令 · 定制】\n请严格保持原代号{{金额说明}}。\n{{代号清单}}\n---';
    const { maskedText } = maskText(
      '与星海智造科技有限公司签约。',
      entities,
      { enabled: true, factor: 1.5 },
      { includeHeader: true, headerTemplate: customTpl }
    );
    expect(maskedText).toContain('【脱敏指令 · 定制】');
    expect(maskedText).toContain('代号清单：【公司A】');
    expect(maskedText).toContain('文中金额已按固定比例缩放');
    expect(stripAntiDriftHeader(maskedText)).toBe('与【公司A】签约。');

    // Open-source attribution registry includes both AI models with URLs
    const models = OPEN_SOURCE_ATTRIBUTIONS.filter((a) => a.group === 'model');
    expect(models.length).toBe(2);
    expect(models.every((m) => m.url.startsWith('https://'))).toBe(true);
  });

  it('v0.8 regression: allows per-span custom overrides on exact, fuzzy, and inline leftover restore matches', () => {
    const entities = syncDetectionsToEntities(
      [
        { start: 0, end: 10, text: '星海智造科技有限公司', category: 'org', source: 'manual', confidence: 1 },
        { start: 11, end: 21, text: '华辰新能源集团有限公司', category: 'org', source: 'manual', confidence: 1 },
      ],
      []
    );
    const llmReply = '由【公司B】牵头，并与 公司 A 核对【公司Z】条款。';
    const initial = analyzeRestore(llmReply, entities, { enabled: false, factor: 1.5 });
    const exactMatch = initial.matches.find((m) => m.kind === 'exact')!;
    const fuzzyMatch = initial.matches.find((m) => m.kind === 'fuzzy')!;
    const leftoverMatch = initial.matches.find((m) => m.kind === 'leftover')!;
    expect(exactMatch.effectiveText).toBe('华辰新能源集团有限公司');
    expect(leftoverMatch.matchedText).toBe('【公司Z】');
    expect(initial.leftoverTokens).toEqual(['【公司Z】']);

    // User corrects swapped exact match (B -> A), switches fuzzy match to short alias, and replaces leftover
    const updated = analyzeRestore(llmReply, entities, { enabled: false, factor: 1.5 }, {
      [exactMatch.id]: { accepted: true, customText: '星海智造科技有限公司' },
      [fuzzyMatch.id]: { accepted: true, customText: '星海智造' },
      [leftoverMatch.id]: { accepted: true, customText: '第三方监管机构' },
    });
    expect(updated.restoredText).toBe('由星海智造科技有限公司牵头，并与 星海智造 核对第三方监管机构条款。');
    expect(updated.leftoverTokens).toEqual([]);
    expect(updated.matches.find((m) => m.id === exactMatch.id)?.isCustomEdited).toBe(true);
  });

  it('v0.9.5 AC-02 & AC-03: scrubs Word <w:delText>, w:author, docProps metadata, nested textboxes, and detects media/charts', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p>
            <w:r><w:t>新签约方为星海智造科技有限公司。</w:t></w:r>
            <w:del w:id="1" w:author="张敏" w:date="2026-12-01T00:00:00Z">
              <w:r><w:delText>旧供应商华辰新能源</w:delText></w:r>
              <w:r><w:delText>集团有限公司</w:delText></w:r>
            </w:del>
            <w:r>
              <w:pict>
                <w:txbxContent>
                  <w:p><w:r><w:t>文本框内：星海智造科技有限公司</w:t></w:r></w:p>
                </w:txbxContent>
              </w:pict>
            </w:r>
          </w:p>
        </w:body>
      </w:document>`
    );
    zip.file(
      'docProps/core.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:title>星海尽调报告</dc:title>
        <dc:creator>张敏</dc:creator>
        <cp:lastModifiedBy>李强</cp:lastModifiedBy>
      </cp:coreProperties>`
    );
    zip.file(
      'docProps/app.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
        <Company>星海智造科技有限公司</Company>
        <Manager>林若溪</Manager>
      </Properties>`
    );
    zip.file('word/media/image1.png', new Uint8Array([137, 80, 78, 71]));
    zip.file('word/charts/chart1.xml', '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>');

    const rawBuf = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await parseDocx(rawBuf, 'revision.docx');
    expect(parsed.plainText).toContain('华辰新能源集团有限公司');
    expect(parsed.hiddenReport?.mediaCount).toBe(1);
    expect(parsed.hiddenReport?.chartCount).toBe(1);
    expect(parsed.hiddenReport?.cleanedCount).toBeGreaterThan(0);

    const entities = syncDetectionsToEntities(
      [
        { start: 0, end: 10, text: '星海智造科技有限公司', category: 'org', source: 'manual', confidence: 1 },
        { start: 11, end: 21, text: '华辰新能源集团有限公司', category: 'org', source: 'manual', confidence: 1 },
      ],
      []
    );
    const { buffer: maskedBuf, hiddenReport } = await maskDocxBuffer(rawBuf, entities, {
      enabled: false,
      factor: 1.5,
    });
    expect(hiddenReport.mediaCount).toBe(1);
    expect(hiddenReport.chartCount).toBe(1);

    const maskedZip = await JSZip.loadAsync(maskedBuf);
    const docXml = await maskedZip.file('word/document.xml')!.async('string');
    const coreXml = await maskedZip.file('docProps/core.xml')!.async('string');
    const appXml = await maskedZip.file('docProps/app.xml')!.async('string');

    expect(docXml).not.toContain('星海智造科技有限公司');
    expect(docXml).not.toContain('华辰新能源');
    expect(docXml).not.toContain('w:author="张敏"');
    expect(docXml).toContain('【公司A】');
    expect(docXml).toContain('【公司B】');
    // Nested textbox paragraph was replaced exactly once, not corrupted by outer paragraph
    expect(docXml).toContain('文本框内：【公司A】');
    // docProps files preserved structurally with sensitive text cleared
    expect(coreXml).toContain('dc:creator');
    expect(coreXml).not.toContain('张敏');
    expect(coreXml).not.toContain('李强');
    expect(coreXml).not.toContain('星海尽调报告');
    expect(appXml).toContain('Company');
    expect(appXml).not.toContain('星海智造科技有限公司');
    expect(appXml).not.toContain('林若溪');

    // Bidirectional restore also restores <w:delText> and nested textbox
    const { buffer: restoredBuf } = await restoreDocxBuffer(maskedBuf, entities, {
      enabled: false,
      factor: 1.5,
    });
    const restoredZip = await JSZip.loadAsync(restoredBuf);
    const restoredXml = await restoredZip.file('word/document.xml')!.async('string');
    expect(restoredXml).toContain('星海智造科技有限公司');
    expect(restoredXml).toContain('华辰新能源集团有限公司');
    expect(restoredXml).toContain('文本框内：星海智造科技有限公司');
  });

  it('v0.9.5 AC-04: skips styles.xml percentage/date cells, rewrites Sheet names + cross-sheet formulas bidirectionally, masks comments/docProps, creates missing calcPr & flags media', async () => {
    expect(isNonScalableFormatCode('0.0%')).toBe(true);
    expect(isNonScalableFormatCode('yyyy"年"m"月"d"日"')).toBe(true);
    expect(isNonScalableFormatCode('#,##0.00')).toBe(false);
    expect(sanitizeExcelSheetName('[公司A]/利润:*?\\超长工作表名称测试123456789012345', new Set(), 0).length).toBeLessThanOrEqual(31);
    expect(
      rewriteSheetReferencesInFormula("='星海科技_利润表'!B2+\"星海科技_利润表!\"+SUM(星海科技_利润表!B2:B3)", [
        { from: '星海科技_利润表', to: '【公司A】_利润表' },
      ])
    ).toBe("='【公司A】_利润表'!B2+\"星海科技_利润表!\"+SUM('【公司A】_利润表'!B2:B3)");

    const zip = new JSZip();
    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
        <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
        <Default Extension="xml" ContentType="application/xml"/>
      </Types>`
    );
    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
      </Relationships>`
    );
    // Intentionally omit <calcPr> to verify auto-creation
    zip.file(
      'xl/workbook.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheets>
          <sheet name="星海科技_利润表" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
          <sheet name="汇总表" sheetId="2" r:id="rId2" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>
        </sheets>
        <definedNames>
          <definedName name="RevCell">'星海科技_利润表'!$B$2</definedName>
        </definedNames>
      </workbook>`
    );
    zip.file(
      'xl/styles.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <numFmts count="2">
          <numFmt numFmtId="164" formatCode="0.0%"/>
          <numFmt numFmtId="165" formatCode="yyyy/mm/dd"/>
        </numFmts>
        <cellXfs count="5">
          <xf numFmtId="0"/>
          <xf numFmtId="10"/>
          <xf numFmtId="164"/>
          <xf numFmtId="14"/>
          <xf numFmtId="165"/>
        </cellXfs>
      </styleSheet>`
    );
    zip.file(
      'xl/sharedStrings.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <si><t>项目</t></si>
        <si><t>收入</t></si>
        <si><t>毛利率</t></si>
        <si><t>增速</t></si>
        <si><t>签约日</t></si>
        <si><t>截止日</t></si>
        <si><t>星海科技核心业务</t></si>
      </sst>`
    );
    zip.file(
      'xl/worksheets/sheet1.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1">
            <c r="A1" t="s"><v>0</v></c>
            <c r="B1" t="s"><v>1</v></c>
            <c r="C1" t="s"><v>2</v></c>
            <c r="D1" t="s"><v>3</v></c>
            <c r="E1" t="s"><v>4</v></c>
            <c r="F1" t="s"><v>5</v></c>
          </row>
          <row r="2">
            <c r="A2" t="s"><v>6</v></c>
            <c r="B2" s="0"><v>123456.789</v></c>
            <c r="C2" s="1"><v>0.35</v></c>
            <c r="D2" s="2"><v>0.185</v></c>
            <c r="E2" s="3"><v>45658</v></c>
            <c r="F2" s="4"><v>45999</v></c>
          </row>
        </sheetData>
      </worksheet>`
    );
    zip.file(
      'xl/worksheets/sheet2.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <sheetData>
          <row r="1">
            <c r="A1" t="inlineStr"><is><t>跨表合计</t></is></c>
            <c r="B1"><f>'星海科技_利润表'!B2</f><v>123456.789</v></c>
          </row>
        </sheetData>
      </worksheet>`
    );
    zip.file(
      'xl/comments1.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
        <authors><author>张敏</author></authors>
        <commentList><comment ref="B2"><text><t>由星海科技财务部核对</t></text></comment></commentList>
      </comments>`
    );
    zip.file(
      'xl/threadedComments/threadedComment1.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments">
        <threadedComment ref="B2"><text>确认星海科技口径</text></threadedComment>
      </ThreadedComments>`
    );
    zip.file(
      'docProps/core.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:creator>张敏</dc:creator>
      </cp:coreProperties>`
    );
    zip.file('xl/media/logo.png', new Uint8Array([1, 2, 3]));
    zip.file('xl/charts/chart1.xml', '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"/>');
    zip.file('xl/drawings/drawing1.xml', '<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"/>');

    const rawBuf = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await parseXlsx(rawBuf, 'model.xlsx');
    expect(parsed.hiddenReport?.mediaCount).toBe(1);
    expect(parsed.hiddenReport?.chartCount).toBe(1);
    expect(parsed.hiddenReport?.drawingCount).toBe(1);
    expect(parsed.plainText).toContain('由星海科技财务部核对');
    expect(parsed.plainText).toContain('确认星海科技口径');

    const entities = syncDetectionsToEntities(
      [{ start: 0, end: 4, text: '星海科技', category: 'org', source: 'manual', confidence: 1 }],
      []
    );
    const scale = { enabled: true, factor: 0.37 };
    const { buffer: maskedBuf, scaledCells, hiddenReport, snapshot } = await maskXlsxBuffer(
      rawBuf,
      entities,
      scale,
      { scaleRawNumericCells: true, projectId: 'proj_fin' }
    );

    // Only B2 (money) was scaled; C2/D2 (percentages) and E2/F2 (dates) were NOT touched
    expect(scaledCells).toBe(1);
    expect(hiddenReport.mediaCount).toBe(1);
    expect(hiddenReport.chartCount).toBe(1);
    expect(hiddenReport.drawingCount).toBe(1);
    expect(snapshot).toBeDefined();
    expect(snapshot?.cells['0!B2']?.originalRaw).toBe('123456.789');

    const mZip = await JSZip.loadAsync(maskedBuf);
    const mWb = await mZip.file('xl/workbook.xml')!.async('string');
    const mS1 = await mZip.file('xl/worksheets/sheet1.xml')!.async('string');
    const mS2 = await mZip.file('xl/worksheets/sheet2.xml')!.async('string');
    const mCmt = await mZip.file('xl/comments1.xml')!.async('string');
    const mThr = await mZip.file('xl/threadedComments/threadedComment1.xml')!.async('string');
    const mCore = await mZip.file('docProps/core.xml')!.async('string');
    const mCustom = await mZip.file('docProps/custom.xml')!.async('string');

    expect(mWb).toContain('name="【公司A】_利润表"');
    expect(mWb).toContain("'【公司A】_利润表'!$B$2");
    expect(mWb).toContain('fullCalcOnLoad="1"');
    expect(mWb).not.toContain('星海科技');
    expect(mS2).toContain("'【公司A】_利润表'!B2");
    expect(mS1).toContain('<c r="C2" s="1"><v>0.35</v></c>');
    expect(mS1).toContain('<c r="D2" s="2"><v>0.185</v></c>');
    expect(mS1).toContain('<c r="E2" s="3"><v>45658</v></c>');
    expect(mS1).toContain('<c r="F2" s="4"><v>45999</v></c>');
    expect(mCmt).not.toContain('星海科技');
    expect(mCmt).not.toContain('张敏');
    expect(mThr).not.toContain('星海科技');
    expect(mCore).not.toContain('张敏');
    expect(mCustom).toContain(DM_SNAPSHOT_PROP_NAME);

    // AC-05: Restore with snapshot achieves 0 floating-point drift on 123456.789 AND restores Sheet name + cross-sheet formulas
    const { buffer: restoredBuf, exactSnapshotCells } = await restoreXlsxBuffer(
      maskedBuf,
      entities,
      scale,
      { unscaleRawNumericCells: true, snapshots: snapshot ? [snapshot] : [] }
    );
    expect(exactSnapshotCells).toBe(1);
    const rZip = await JSZip.loadAsync(restoredBuf);
    const rS1 = await rZip.file('xl/worksheets/sheet1.xml')!.async('string');
    const rS2 = await rZip.file('xl/worksheets/sheet2.xml')!.async('string');
    const rWb = await rZip.file('xl/workbook.xml')!.async('string');
    const rCmt = await rZip.file('xl/comments1.xml')!.async('string');
    expect(rS1).toContain('<c r="B2" s="0"><v>123456.789</v></c>');
    expect(rWb).toContain('name="星海科技_利润表"');
    expect(rWb).toContain("'星海科技_利润表'!$B$2");
    expect(rS2).toContain("'星海科技_利润表'!B2");
    expect(rCmt).toContain('由星海科技财务部核对');

    // AC-05 fallback: If LLM edits cell B2 to a new scaled value (e.g. 370), restore falls back to / factor = 1000
    const editedZip = await JSZip.loadAsync(maskedBuf);
    const editedS1 = (await editedZip.file('xl/worksheets/sheet1.xml')!.async('string')).replace(
      `<v>${snapshot!.cells['0!B2'].scaledValue}</v>`,
      '<v>370</v>'
    );
    editedZip.file('xl/worksheets/sheet1.xml', editedS1);
    const editedBuf = await editedZip.generateAsync({ type: 'arraybuffer' });
    const { buffer: fallbackRestoredBuf, exactSnapshotCells: exactAfterEdit } = await restoreXlsxBuffer(
      editedBuf,
      entities,
      scale,
      { unscaleRawNumericCells: true, snapshots: snapshot ? [snapshot] : [] }
    );
    expect(exactAfterEdit).toBe(0);
    const fbZip = await JSZip.loadAsync(fallbackRestoredBuf);
    expect(await fbZip.file('xl/worksheets/sheet1.xml')!.async('string')).toContain('<v>1000</v>');

    // AC-05 .dmvault encryption carries optional Excel snapshots cleanly & strips them from ProjectWorkspace
    const proj = createEmptyProject('财务尽调');
    proj.entities = entities;
    const vaultWithSnap = await exportEncryptedVault(proj, 'pass1234', snapshot ? [snapshot] : []);
    const decryptedWithSnap = await importEncryptedVaultWithSnapshots(vaultWithSnap, 'pass1234');
    expect(decryptedWithSnap.excelSnapshots.length).toBe(1);
    expect(decryptedWithSnap.excelSnapshots[0].cells['0!B2'].originalRaw).toBe('123456.789');
    expect('_sessionExcelSnapshots' in decryptedWithSnap.project).toBe(false);

    // Backward compatibility: legacy .dmvault without snapshots still imports cleanly
    const legacyVault = await exportEncryptedVault(proj, 'pass1234');
    const decryptedLegacy = await importEncryptedVaultWithSnapshots(legacyVault, 'pass1234');
    expect(decryptedLegacy.excelSnapshots).toEqual([]);
  });

  it('v0.9.5 AC-06: blocks >20MB files, legacy .doc/.xls, and OLE-encrypted .docx/.xlsx with clear guidance', async () => {
    const fakeHuge = { name: 'huge.txt', size: MAX_IMPORT_FILE_BYTES + 1 } as File;
    await expect(importLocalFile(fakeHuge)).rejects.toThrow('超过单文件 20 MB 安全上限');

    const fakeDoc = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])], 'old.doc');
    await expect(importLocalFile(fakeDoc)).rejects.toThrow('老版 Word 二进制格式');

    const fakeXls = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])], 'old.xls');
    await expect(importLocalFile(fakeXls)).rejects.toThrow('老版 Excel 二进制格式');

    const oleEncryptedDocx = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]).buffer;
    await expect(parseDocx(oleEncryptedDocx, 'secret.docx')).rejects.toThrow('打开密码加密保护');
    await expect(parseXlsx(oleEncryptedDocx, 'secret.xlsx')).rejects.toThrow('打开密码加密保护');
  });

  it('v0.9.5 AC-07: parses multi-line bulk sensitive term lists with comma/Chinese-comma/tab aliases and deduplicates cleanly', () => {
    const raw = [
      '星海智造科技有限公司, 星海智造, 星海',
      '蓝鲸二期并购项目，蓝鲸计划',
      '华辰新能源集团有限公司\t华辰新能源',
      '星海智造科技有限公司, 星海科技', // duplicate canonical -> merges alias
      '   ',
      '远航资本',
    ].join('\n');

    const parsed = parseBulkSensitiveTerms(raw, 'org');
    expect(parsed.length).toBe(4);
    expect(parsed[0]).toEqual({
      canonical: '星海智造科技有限公司',
      aliases: ['星海智造', '星海', '星海科技'],
      category: 'org',
    });

    const { entities, addedCount, mergedCount } = mergeBulkTermsIntoEntities([], parsed);
    expect(addedCount).toBe(4);
    expect(mergedCount).toBe(0);
    expect(entities.map((e) => e.placeholder)).toEqual(['【公司A】', '【公司B】', '【公司C】', '【公司D】']);

    // Re-importing with one new alias merges instead of creating duplicates
    const second = mergeBulkTermsIntoEntities(
      entities,
      parseBulkSensitiveTerms('星海智造科技有限公司, 星海集团\n新目标公司', 'org')
    );
    expect(second.addedCount).toBe(1);
    expect(second.mergedCount).toBe(1);
    expect(second.entities.find((e) => e.canonical === '星海智造科技有限公司')?.aliases).toContain('星海集团');

    // Global glossary bulk import works identically
    const glRes = mergeBulkTermsIntoGlossary([], parsed);
    expect(glRes.addedCount).toBe(4);
  });
});
