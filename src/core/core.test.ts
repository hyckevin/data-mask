import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
  cleanAiEntity,
  detectLayer1,
  extractValidatedLlmDetections,
  isValidChineseIdCard,
} from './detector';
import { maskDocxBuffer, parseDocx, restoreDocxBuffer } from './docxProcessor';
import {
  maskText,
  mergeEntities,
  scaleMoneyText,
  syncDetectionsToEntities,
  unscaleMoneyText,
} from './masker';
import { analyzeRestore } from './restorer';
import {
  applyGlossaryToProject,
  createEmptyProject,
  exportEncryptedVault,
  importEncryptedVault,
  mergeEntitiesIntoGlossary,
} from './storage';
import { maskXlsxBuffer, parseXlsx, restoreXlsxBuffer } from './xlsxProcessor';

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
});
