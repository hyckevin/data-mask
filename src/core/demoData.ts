import type { ProjectWorkspace } from './types';

export const DEMO_PROJECT_NAME = '北极星二期尽调（虚构演示）';

export const DEMO_DOCUMENT_FILENAME = '合作备忘_北极星二期_虚构样例.txt';

export const DEMO_DOCUMENT_TEXT = `关于向星海智造科技有限公司采购核心模组的合作备忘（完全虚构演示数据）

一、合作背景与主体
本项目内部代号为「北极星二期」，甲方为华辰新能源集团有限公司，乙方为星海智造科技有限公司（简称「星海智造」）。乙方统一社会信用代码：91310000MA1K998877，办公地址位于上海市浦东新区张江高科路88号B座12层。

二、核心负责人与联络方式
甲方项目牵头人为陈明远，联系电话 13812345678，工作邮箱 chen.mingyuan@huachen-demo.example；乙方对接人为林若溪（林经理），联系电话 13987654321，邮箱 lin.rx@xinghai-demo.example。

三、阶段报价与付款安排
1. 首期核心模组采购报价为 ¥1,280 万，占本轮总预算 ¥3,200 万的 40%；
2. 二期扩容配套服务费预计为 ¥640 万，星海智造承诺在验收通过后 15 个工作日内开具发票；
3. 若交付周期提前 30 天，华辰新能源集团有限公司将追加绩效激励 ¥120 万。`;

/**
 * Realistic simulated LLM response containing:
 * - Exact placeholders (`【公司A】`, `【项目A】`, `【高管A】`)
 * - Intentionally deformed placeholders (`公司 A`, `[公司B]`, `A项目`) to demonstrate fault-tolerant amber detection!
 * - Scaled financial amounts (at factor 1.50: ¥1,920 万 / ¥4,800 万 / ¥960 万)
 */
export const DEMO_LLM_REPLY = `基于你提供的【项目A】合作备忘，我整理了三点商务谈判建议与风险提示：

1. 主体与付款节奏审核
建议要求【公司A】在首期款 ¥1,920 万（占总预算 ¥4,800 万的 40%）支付前，补充核心模组良率验收条款；同时明确 公司 A 的二期扩容费用 ¥960 万不得随原材料价格波动单方面上调。

2. 权责与里程碑绑定
[公司B]作为采购方，应由【高管A】与【高管B】在签署前书面确认「提前 30 天交付」的验收基准日，避免就 A项目 的追加绩效激励 ¥180 万产生口径分歧。

3. 通知送达条款
建议将正式违约通知送达方式明确限定为双方预留邮箱（【联络1】与【联络3】），并要求在 3 个工作日内书面回执。`;

export function createDemoWorkspace(): ProjectWorkspace {
  const now = Date.now();
  return {
    id: 'proj_demo_polaris',
    name: DEMO_PROJECT_NAME,
    createdAt: now,
    updatedAt: now,
    antiDriftHeader: true,
    moneyScale: {
      enabled: true,
      factor: 1.5,
    },
    customRules: [],
    docHistory: [
      {
        id: 'doc_demo_1',
        fileName: DEMO_DOCUMENT_FILENAME,
        kind: 'text',
        entityCount: 10,
        updatedAt: now,
      },
    ],
    entities: [
      {
        id: 'demo_org_1',
        category: 'org',
        canonical: '星海智造科技有限公司',
        aliases: ['星海智造'],
        placeholder: '【公司A】',
        enabled: true,
        source: 'heuristic',
      },
      {
        id: 'demo_org_2',
        category: 'org',
        canonical: '华辰新能源集团有限公司',
        aliases: [],
        placeholder: '【公司B】',
        enabled: true,
        source: 'heuristic',
      },
      {
        id: 'demo_proj_1',
        category: 'proj',
        canonical: '北极星二期',
        aliases: [],
        placeholder: '【项目A】',
        enabled: true,
        source: 'heuristic',
      },
      {
        id: 'demo_person_1',
        category: 'person',
        canonical: '陈明远',
        aliases: [],
        placeholder: '【高管A】',
        enabled: true,
        source: 'heuristic',
      },
      {
        id: 'demo_person_2',
        category: 'person',
        canonical: '林若溪',
        aliases: ['林经理'],
        placeholder: '【高管B】',
        enabled: true,
        source: 'heuristic',
      },
      {
        id: 'demo_money_1',
        category: 'money',
        canonical: '¥1,280 万',
        aliases: [],
        placeholder: '【金额1】',
        enabled: true,
        source: 'rule',
        numericValue: 1280,
      },
      {
        id: 'demo_money_2',
        category: 'money',
        canonical: '¥3,200 万',
        aliases: [],
        placeholder: '【金额2】',
        enabled: true,
        source: 'rule',
        numericValue: 3200,
      },
      {
        id: 'demo_money_3',
        category: 'money',
        canonical: '¥640 万',
        aliases: [],
        placeholder: '【金额3】',
        enabled: true,
        source: 'rule',
        numericValue: 640,
      },
      {
        id: 'demo_money_4',
        category: 'money',
        canonical: '¥120 万',
        aliases: [],
        placeholder: '【金额4】',
        enabled: true,
        source: 'rule',
        numericValue: 120,
      },
      {
        id: 'demo_contact_1',
        category: 'contact',
        canonical: 'chen.mingyuan@huachen-demo.example',
        aliases: [],
        placeholder: '【联络1】',
        enabled: true,
        source: 'rule',
      },
      {
        id: 'demo_contact_2',
        category: 'contact',
        canonical: '13812345678',
        aliases: [],
        placeholder: '【联络2】',
        enabled: true,
        source: 'rule',
      },
      {
        id: 'demo_contact_3',
        category: 'contact',
        canonical: 'lin.rx@xinghai-demo.example',
        aliases: [],
        placeholder: '【联络3】',
        enabled: true,
        source: 'rule',
      },
      {
        id: 'demo_contact_4',
        category: 'contact',
        canonical: '13987654321',
        aliases: [],
        placeholder: '【联络4】',
        enabled: true,
        source: 'rule',
      },
      {
        id: 'demo_contact_5',
        category: 'contact',
        canonical: '91310000MA1K998877',
        aliases: [],
        placeholder: '【联络5】',
        enabled: true,
        source: 'rule',
      },
      {
        id: 'demo_contact_6',
        category: 'contact',
        canonical: '上海市浦东新区张江高科路88号B座12层',
        aliases: [],
        placeholder: '【联络6】',
        enabled: true,
        source: 'heuristic',
      },
    ],
  };
}
