import { describe, expect, it } from 'vitest';
import { extractSlotsWithProvider } from '@/services/aiClient';
import { parseConditionExpr } from '../dsl';
import { evaluateUnderwriting } from '../engine';
import { exportRulesToExcelBytes, parseRulesFromExcelBuffer } from '../excelCodec';
import { normalizeDiseaseName } from '../normalizer';
import { getSeedRules } from '../seedData';
import {
  computeNextDialogAction,
  createInitialDialogState,
  createInitialFacts,
  mergeCustomerFacts,
} from '../stateMachine';
import type { CustomerFacts, RuleRecord } from '../types';

const ALL_RULES = getSeedRules();
const PRODUCT_TYPES = ['寿险', '重疾险', '健康险', '意外险'];
const HEALTHY_BASE = '40岁男，2类职业，身高172cm，体重66kg，不抽烟不喝酒';

/** 规则库里「疾病 患有 X」的全部病名；吸烟、饮酒是规则表遗留的误填，不算疾病 */
const RULE_DISEASES = Array.from(
  new Set(
    ALL_RULES.flatMap((r) => [...r.andClauses, ...r.orClauses])
      .filter((c) => c.field === '疾病')
      .map((c) => String(c.value))
  )
).filter((name) => name !== '吸烟' && name !== '饮酒');

/** 与客户端未配置模型 Key 时走同一入口 */
async function extractOffline(
  userText: string,
  rules: RuleRecord[] = ALL_RULES,
  currentFacts: CustomerFacts = createInitialFacts()
): Promise<CustomerFacts> {
  const result = await extractSlotsWithProvider({
    profile: null,
    offlineFallbackEnabled: true,
    userText,
    currentFacts,
    productName: '定期寿险家庭版',
    rules,
  });
  expect(result.usedRemoteAi).toBe(false);
  return mergeCustomerFacts(currentFacts, result.factsPatch);
}

async function diseasesOf(userText: string, rules?: RuleRecord[]): Promise<string[]> {
  return (await extractOffline(userText, rules)).diseases;
}

function buildRule(conditionExpr: string, patch: Partial<RuleRecord> = {}): RuleRecord {
  return {
    ...ALL_RULES[0],
    ...patch,
    ruleCode: patch.ruleCode ?? 'UW-TEST-001',
    conditionExpr,
    ...parseConditionExpr(conditionExpr),
  };
}

describe('离线模式按实时规则库识别疾病', () => {
  it('规则库每种疾病以「我有X」说出，都只识别为对应的标准名', async () => {
    expect(RULE_DISEASES).toHaveLength(268);
    const wrong: string[] = [];
    for (const name of RULE_DISEASES) {
      const actual = await diseasesOf(`我有${name}`);
      if (actual.join('|') !== normalizeDiseaseName(name)) {
        wrong.push(`${name} -> [${actual.join('、')}]`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('用对话说出疾病与直接登记该疾病，各险种结论一致', async () => {
    const base = await extractOffline(HEALTHY_BASE);
    expect(base.diseases).toEqual([]);
    const wrong: string[] = [];
    for (const name of RULE_DISEASES) {
      const spoken = await extractOffline(`${HEALTHY_BASE}，${name}`);
      const registered = mergeCustomerFacts(base, { diseases: [name], hasMedicalHistory: true });
      for (const productType of PRODUCT_TYPES) {
        const actual = evaluateUnderwriting({ productType, facts: spoken, rules: ALL_RULES });
        const expected = evaluateUnderwriting({ productType, facts: registered, rules: ALL_RULES });
        if (actual.finalConclusion !== expected.finalConclusion) {
          wrong.push(`${productType} ${name}：${actual.finalConclusion}，应为${expected.finalConclusion}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('回归气胸漏识别：寿险客户说出气胸须延期承保', async () => {
    const facts = await extractOffline(`${HEALTHY_BASE}，气胸`);
    expect(facts.diseases).toEqual(['气胸']);

    // 气胸没有专属追问树和细分规则：先走一次通用追问（确诊时间、治疗、复查），答完即进入确认卡
    const action = computeNextDialogAction({
      productType: '寿险',
      facts,
      state: createInitialDialogState(),
      turnCount: 1,
      rules: ALL_RULES,
    });
    expect(action.showConfirmCard).toBe(false);
    expect(action.assistantPrompt).toContain('确诊多久');

    const answered = await extractOffline('半年前确诊的，已经停药，复查正常', ALL_RULES, facts);
    const next = computeNextDialogAction({
      productType: '寿险',
      facts: answered,
      state: action.nextState,
      turnCount: 2,
      rules: ALL_RULES,
    });
    expect(next.showConfirmCard).toBe(true);

    const decision = evaluateUnderwriting({ productType: '寿险', facts: answered, rules: ALL_RULES });
    expect(decision.finalConclusion).toBe('延期承保');
    expect(decision.matchedRules.map((r) => r.ruleCode)).toContain('UW-CC-036');
  });

  it('后台新建与 Excel 导入的规则病名立即可识别', async () => {
    // 病名不带“病、症、炎”等字样，只能靠规则库提供
    const created = buildRule('疾病患有肺泡蛋白沉积 且 (年龄大于等于18 或 疾病患有腕管卡压)');
    expect(await diseasesOf('我有肺泡蛋白沉积')).toEqual([]);
    expect(await diseasesOf('我有肺泡蛋白沉积', [...ALL_RULES, created])).toEqual(['肺泡蛋白沉积']);
    expect(await diseasesOf('我有腕管卡压', [created])).toEqual(['腕管卡压']);

    const imported = parseRulesFromExcelBuffer(exportRulesToExcelBytes([created]), 'UW-TEST');
    expect(imported.errors).toHaveLength(0);
    expect(await diseasesOf('我有肺泡蛋白沉积', imported.rules)).toEqual(['肺泡蛋白沉积']);
  });

  it('规则停用、删除或整库替换后，原有病名仍能识别并转人工，不会变成标准体', async () => {
    const isPneumothorax = (r: RuleRecord) => r.conditionExpr === '疾病患有气胸';
    const libraries = {
      停用: ALL_RULES.map((r) => (isPneumothorax(r) ? { ...r, enabled: false } : r)),
      删除: ALL_RULES.filter((r) => !isPneumothorax(r)),
      整库替换: [buildRule('疾病患有肺泡蛋白沉积')],
    };
    for (const [change, rules] of Object.entries(libraries)) {
      const facts = await extractOffline(`${HEALTHY_BASE}，气胸`, rules);
      expect(facts.diseases, change).toEqual(['气胸']);
      const decision = evaluateUnderwriting({ productType: '寿险', facts, rules });
      expect(decision.finalConclusion, change).toBe('转人工');
    }
    const custom = { ...buildRule('疾病患有肺泡蛋白沉积'), enabled: false };
    expect(await diseasesOf('我有肺泡蛋白沉积', [custom])).toEqual(['肺泡蛋白沉积']);
  });

  it('西文大小写与中英文之间的空格不影响识别', async () => {
    expect(await diseasesOf('我有iga肾病')).toEqual(['IgA肾病']);
    expect(await diseasesOf('我有 IgA 肾病')).toEqual(['IgA肾病']);
    expect(await diseasesOf('心电图提示 st 段改变')).toEqual(['ST段改变']);
    expect(await diseasesOf('确诊 1 型糖尿病')).toEqual(['1型糖尿病']);
  });
});

describe('离线模式的误命中防护', () => {
  it('具体病名不会连带命中名称里包含的其他疾病', async () => {
    expect(await diseasesOf('不完全左束支传导阻滞')).toEqual(['不完全左束支传导阻滞']);
    expect(await diseasesOf('不完全性左束支传导阻滞')).toEqual(['不完全左束支传导阻滞']);
    expect(await diseasesOf('新生儿黄疸')).toEqual(['新生儿黄疸']);
    expect(await diseasesOf('不稳定型心绞痛')).toEqual(['不稳定型心绞痛']);
    expect(await diseasesOf('妊娠糖尿病')).toEqual(['妊娠期糖尿病']);
    expect(await diseasesOf('非酒精性脂肪肝')).toEqual(['脂肪肝']);
    // 分别说出时仍须各自记录
    expect(await diseasesOf('有糖尿病，怀孕时查出妊娠期糖尿病')).toEqual(
      expect.arrayContaining(['糖尿病', '妊娠期糖尿病'])
    );
  });

  it('规则库每种疾病的否定说法都不记录', async () => {
    const wrong: string[] = [];
    for (const name of RULE_DISEASES) {
      for (const text of [`没有${name}`, `无${name}`, `从来没得过${name}`, `否认${name}病史`]) {
        const actual = await diseasesOf(text);
        if (actual.length > 0) wrong.push(`${text} -> [${actual.join('、')}]`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('并列否定与后置否定不记录', async () => {
    for (const text of [
      '没有气胸',
      '无丙肝',
      '没有高血压、糖尿病、气胸',
      '无高血压糖尿病史',
      '否认高血压、糖尿病及冠心病史',
      '没有高血压和气胸，也没有丙肝',
      '无吸烟、饮酒、高血压史',
      '胸片未见明显气胸',
      '不是气胸',
      '没有明显的气胸',
      '气胸没有，丙肝也没有',
      '高血压、糖尿病都没有',
      '高血压：无 糖尿病：无',
      '没怀孕',
    ]) {
      expect(await diseasesOf(text), text).toEqual([]);
    }
  });

  it('否定只作用于被否定的疾病，含义不明时保留记录', async () => {
    const cases: Array<[string, string[]]> = [
      ['没有高血压，有气胸', ['气胸']],
      ['没有高血压但有气胸', ['气胸']],
      ['没有高血压，气胸三年了', ['气胸']],
      ['不抽烟不喝酒、气胸', ['气胸']],
      ['饮酒：无 气胸：有', ['气胸']],
      ['气胸没有复发', ['气胸']],
      ['没有气胸复发', ['气胸']],
      ['已经没有气胸了', ['气胸']],
      ['血压不高血脂高', ['高血脂']],
      ['没有糖尿病并发症', ['糖尿病']],
      ['高血压没有吃药', ['高血压']],
      ['除了气胸都没有', ['气胸']],
      ['以前没有气胸，去年查出气胸', ['气胸']],
      ['我是不是气胸还不确定', ['气胸']],
      ['不知道有没有气胸', ['气胸']],
      ['不能排除气胸', ['气胸']],
    ];
    for (const [text, expected] of cases) {
      expect(await diseasesOf(text), text).toEqual(expected);
    }
  });

  it('跨词拼出的病名与疫苗名不算疾病', async () => {
    for (const text of [
      '运动后喘气胸闷',
      '裸眼远视力1.0',
      '从事物流产品销售',
      '空腹水平血糖5.2',
      '症状消失明显',
      '血便常规正常',
      '尿蛋白尿酸都正常',
      '无其他神经症状',
      '打过乙肝疫苗和肺炎球菌疫苗',
    ]) {
      expect(await diseasesOf(text), text).toEqual([]);
    }
    // 相近写法里真实的疾病不受影响
    expect(await diseasesOf('去年发生气胸，胸闷')).toEqual(['气胸']);
    expect(await diseasesOf('肺炎住过院，打过疫苗')).toEqual(['肺炎']);
  });

  it('回归 R676-678 隔离：吸烟饮酒只进生活习惯槽位', async () => {
    for (const text of ['我吸烟，也饮酒', '有吸烟史和饮酒史', '长期抽烟喝酒', '吸烟', '饮酒']) {
      const facts = await extractOffline(text);
      expect(facts.diseases, text).toEqual([]);
      for (const productType of PRODUCT_TYPES) {
        const decision = evaluateUnderwriting({ productType, facts, rules: ALL_RULES });
        expect(decision.finalConclusion, `${productType} ${text}`).toBe('标准体承保');
      }
    }
    const facts = await extractOffline('我吸烟，也饮酒');
    expect([facts.smoking, facts.drinking]).toEqual(['是', '是']);

    // 后台以其他写法新建的同类规则同样不得进入疾病列表
    const variants = ['抽烟', '喝酒', '吸烟史'].map((name, i) =>
      buildRule(`疾病患有${name}`, { ruleCode: `UW-TEST-10${i}` })
    );
    expect(await diseasesOf('我抽烟喝酒，有吸烟史', [...ALL_RULES, ...variants])).toEqual([]);
    // 酒精依赖是真实疾病，须照常识别
    expect(await diseasesOf('有酒精依赖')).toEqual(['酒精依赖']);
  });
});

describe('离线模式识别规则库以外的叫法', () => {
  it('同义说法归入规则库的标准病名', async () => {
    const cases: Array<[string, string[]]> = [
      ['丙型肝炎', ['丙肝']],
      ['乙型肝炎', ['乙肝']],
      ['甲型肝炎', ['甲型病毒性肝炎']],
      ['中风', ['缺血性脑卒中']],
      ['脑梗', ['缺血性脑卒中']],
      ['心梗', ['急性心肌梗死']],
      ['心肌梗死', ['急性心肌梗死']],
      ['红斑狼疮', ['系统性红斑狼疮']],
      ['慢阻肺', ['慢性阻塞性肺疾病']],
      ['甲癌', ['甲状腺癌']],
      ['高脂血症', ['高血脂']],
      ['牛皮癣', ['银屑病']],
      ['血压高', ['高血压']],
      ['做过胆囊切除手术', ['胆囊切除术']],
      ['一型糖尿病', ['1型糖尿病']],
      ['得过癌症', ['癌症史']],
      ['三高', ['高血压', '高血脂', '高血糖']],
    ];
    for (const [text, expected] of cases) {
      expect(await diseasesOf(text), text).toEqual(expected);
    }
  });

  it('甲状腺癌以外的具体癌症按「除甲癌外的恶性肿瘤」拒保', async () => {
    for (const name of ['肺癌', '胃癌', '肝癌', '结肠癌', '直肠癌', '宫颈癌', '前列腺癌', '胰腺癌', '淋巴瘤']) {
      const facts = await extractOffline(`${HEALTHY_BASE}，得过${name}`);
      expect(facts.diseases, name).toEqual(['除甲癌外的恶性肿瘤']);
      for (const productType of ['寿险', '重疾险', '健康险']) {
        const decision = evaluateUnderwriting({ productType, facts, rules: ALL_RULES });
        expect(decision.finalConclusion, `${productType} ${name}`).toBe('拒保');
      }
    }
    // 原位癌与癌前病变不等于恶性肿瘤，交由人工判断
    expect(await diseasesOf('宫颈原位癌')).toEqual(['宫颈原位癌']);
    expect(await diseasesOf('胃癌前病变')).toEqual(['胃癌前病变']);
    // 后台单独配置了该癌种的规则时，以具体病名为准
    const specific = buildRule('疾病患有肺癌', { ruleCode: 'UW-TEST-201' });
    expect(await diseasesOf('得过肺癌', [...ALL_RULES, specific])).toEqual(['肺癌']);
    expect(await diseasesOf('得过胃癌', [...ALL_RULES, specific])).toEqual(['除甲癌外的恶性肿瘤']);
  });

  it('规则库未收录的病名按原话记录，各险种一律转人工', async () => {
    const wrong: string[] = [];
    for (const name of [
      '腰椎间盘突出', '胃溃疡', '十二指肠溃疡', '过敏性鼻炎', '中耳炎', '胃炎', '肾炎', '盆腔炎',
      '类风湿性关节炎', '滑膜炎', '房颤', '早搏', '心律不齐', '脑出血', '脑溢血', '脑瘤', '肝血管瘤',
      '甲状腺囊肿', '胃息肉', '肺结核', '贫血', '骨折', '骨质疏松', '脊柱侧弯', '淋巴结肿大', '静脉血栓',
      '肺栓塞', '多发性硬化', '艾滋病', '梅毒', '荨麻疹', '面瘫', '自闭症', '败血症',
      '前列腺增生', '乳腺增生', '糖尿病视网膜病变', '尿路感染', 'HPV感染', '静脉曲张',
      '肺脓肿', '肺动脉高压', '主动脉夹层', '心衰', '脑瘫', '半月板损伤', '血小板减少', '甲状腺功能异常', '转氨酶高',
      '腰椎间盘突出症', '骨髓增生异常综合征', '心脏支架', '化疗', '高血糖', '慢性病', '心血管疾病',
    ]) {
      const facts = await extractOffline(`${HEALTHY_BASE}，${name}`);
      if (!facts.diseases.some((d) => d === name || name === `糖尿病${d}`)) {
        wrong.push(`${name} -> [${facts.diseases.join('、')}]`);
      }
      if (name.startsWith('糖尿病')) continue;
      for (const productType of PRODUCT_TYPES) {
        const { finalConclusion } = evaluateUnderwriting({ productType, facts, rules: ALL_RULES });
        if (finalConclusion !== '转人工') wrong.push(`${productType} ${name}：${finalConclusion}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('从整句话中取出干净的病名', async () => {
    const cases: Array<[string, string[]]> = [
      ['我三年前查出过敏性鼻炎，现在好了', ['过敏性鼻炎']],
      ['去年体检发现有轻度的胃溃疡和贫血', ['胃溃疡', '贫血']],
      ['40岁男胃溃疡', ['胃溃疡']],
      ['高血压，还有腰椎间盘突出', ['高血压', '腰椎间盘突出']],
      ['因为脑出血住过院', ['脑出血']],
      ['小时候得过肺结核', ['肺结核']],
      ['没有高血压，但有胃溃疡', ['胃溃疡']],
      ['痛风性关节炎', ['高尿酸血症', '痛风性关节炎']],
    ];
    for (const [text, expected] of cases) {
      expect(await diseasesOf(text), text).toEqual(expected);
    }
  });

  it('未收录病名的否定说法不记录', async () => {
    for (const text of [
      '没有胃溃疡',
      '没有高血压、鼻炎、胃溃疡',
      '无肿瘤、结核、贫血史',
      '没有得过癌症',
      '否认肺癌、肝炎病史',
      '没有任何慢性病和遗传病',
      '没有其他疾病',
      '没有三高',
      '没有明显的腰椎间盘突出',
      '没骨折过',
      '没有做过化疗，没装过支架',
      '没有重大疾病和慢性病',
    ]) {
      expect(await diseasesOf(text), text).toEqual([]);
    }
  });

  it('健康客户的日常说法与产品咨询不会误记疾病', async () => {
    for (const text of [
      '30岁，男性，程序员，身体健康没有既往病史',
      '身体健康，无既往病史及用药',
      '平时很少生病，从来不生病',
      '没什么大病，也没什么小毛病',
      '从小没生过大病',
      '体检一切正常，没有任何症状',
      '我想买重大疾病保险，重疾险保哪些疾病',
      '得了病怎么赔，什么病不能保',
      '既往症保不保，有没有并发症责任',
      '从事肿瘤科医生工作',
      '我是精神病院护士',
      '职业属于中风险等级',
      '在疾病防控中心上班',
      '打过宫颈癌疫苗，肿瘤标志物正常',
      '做过宫颈癌筛查，没有问题',
      '血压高压120低压80',
      '血压高不高都能买吗',
      '工作表现突出，沟通没有障碍',
      '天气炎热，偶尔吃消炎药',
      '病历丢了，请过病假',
      '想了解防癌险和癌症险的区别',
    ]) {
      expect(await diseasesOf(text), text).toEqual([]);
    }
  });

  it('对已登记疾病的补充描述不会另记为新疾病', async () => {
    const withNodule = { ...createInitialFacts(), diseases: ['甲状腺结节'] };
    for (const text of ['结节最大径6mm', '是良性结节，3级', '4类结节', '结节已经切除了']) {
      expect((await extractOffline(text, ALL_RULES, withNodule)).diseases, text).toEqual(['甲状腺结节']);
    }
    expect(await diseasesOf('甲状腺结节3级，结节最大径6mm')).toEqual(['甲状腺结节']);
    // 未登记过时，单说“有结节”也不能放行
    expect(await diseasesOf('有结节')).toEqual(['结节']);
  });

  it('右束支传导阻滞单独识别：只有老师规则时转人工，不再连坐「束支传导阻滞」拒保', async () => {
    const cases: Array<[string, string]> = [
      ['体检发现右束支传导阻滞', '右束支传导阻滞'],
      ['心电图提示不完全右束支传导阻滞', '不完全右束支传导阻滞'],
      ['不完全性右束支传导阻滞', '不完全右束支传导阻滞'],
      ['完全性右束支传导阻滞', '完全右束支传导阻滞'],
    ];
    for (const [text, expected] of cases) {
      const facts = await extractOffline(`${HEALTHY_BASE}，${text}`);
      expect(facts.diseases, text).toEqual([expected]);
      for (const productType of PRODUCT_TYPES) {
        const decision = evaluateUnderwriting({ productType, facts, rules: ALL_RULES });
        expect(decision.finalConclusion, `${productType} ${text}`).toBe('转人工');
      }
    }
    // 多束支 / 泛称束支传导阻滞仍正常命中拒保规则
    const multi = await extractOffline(`${HEALTHY_BASE}，多束支传导阻滞`);
    expect(multi.diseases).toEqual(['束支传导阻滞']);
    expect(
      evaluateUnderwriting({ productType: '健康险', facts: multi, rules: ALL_RULES }).finalConclusion
    ).toBe('拒保');
  });

  it('明确说是家族史时不记为本人患病，但仍转人工', async () => {
    for (const [text, expected] of [
      ['有癌症家族史', '癌症家族史'],
      ['家族有糖尿病史', '糖尿病家族史'],
      ['有胃溃疡家族史', '胃溃疡家族史'],
    ]) {
      const facts = await extractOffline(`${HEALTHY_BASE}，${text}`);
      expect(facts.diseases, text).toEqual([expected]);
      const decision = evaluateUnderwriting({ productType: '重疾险', facts, rules: ALL_RULES });
      expect(decision.finalConclusion, text).toBe('转人工');
    }
    expect(await diseasesOf('没有癌症家族史')).toEqual([]);
  });
});
