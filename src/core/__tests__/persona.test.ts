import { describe, expect, it, vi, afterEach } from 'vitest';
import { hintForQuestion } from '../companionLines';
import { acceptRestyled, buildRestylePrompt, getPersona, PERSONAS, styleGreeting, styleReply } from '../persona';
import { PROJECT_EXTRA_RULES } from '../projectSeed';
import { getSeedRules, SEED_PROVIDERS } from '../seedData';
import { buildOpeningGreeting, computeNextDialogAction, createInitialDialogState, createInitialFacts, mergeCustomerFacts } from '../stateMachine';
import type { CustomerFacts, ReplyAsk } from '../types';
import { restyleReplyWithProvider } from '../../services/aiClient';

const RULES = [...getSeedRules(), ...PROJECT_EXTRA_RULES];
const BASE: Partial<CustomerFacts> = {
  age: 45, gender: '男', occupationClass: 1, heightCm: 172, weightKg: 70, smoking: '否', drinking: '否', hasMedicalHistory: false,
};
const next = (facts: Partial<CustomerFacts>, turnCount = 1) =>
  computeNextDialogAction({
    productType: '健康险',
    facts: mergeCustomerFacts(createInitialFacts(), facts),
    state: createInitialDialogState(),
    turnCount,
    rules: RULES,
  });

/** 六种场合各取一句状态机真正会说的话 */
const TURNS = {
  tree: next({ ...BASE, diseases: ['肠息肉'] }),
  indicator: next({ ...BASE, diseases: ['高血压'] }),
  generic: next({ ...BASE, diseases: ['癫痫'] }),
  base: next({ age: 45 }),
  gaps: next({ age: 45 }, 9),
  confirm: next(BASE),
};

describe('助手说话风格', () => {
  it('六种场合都能取到样本，标准风格与原话一字不差', () => {
    for (const [kind, action] of Object.entries(TURNS)) {
      expect(action.ask.kind).toBe(kind);
      expect(styleReply(PERSONAS[0], action.ask, action.assistantPrompt)).toBe(action.assistantPrompt);
    }
  });

  it('换什么风格，要问的内容都一字不改，也都通得过给大模型设的那道检查', () => {
    for (const persona of PERSONAS.slice(1)) {
      for (const [kind, action] of Object.entries(TURNS)) {
        const text = styleReply(persona, action.ask, action.assistantPrompt);
        const bolds = Array.from(text.matchAll(/\*\*([\s\S]+?)\*\*/g)).map((m) => m[1]);
        expect(bolds, `${persona.name} ${kind}`).toEqual(action.ask.text ? [action.ask.text] : []);
        expect(acceptRestyled(text, action.ask, action.assistantPrompt, '确诊 3 年'), `${persona.name} ${kind}`).toBe(text);
        expect(hintForQuestion(bolds.join('、'))).toBe(hintForQuestion(action.ask.text));
      }
    }
  });

  it('五种风格说的话互不相同', () => {
    for (const action of Object.values(TURNS)) {
      const said = PERSONAS.map((p) => styleReply(p, action.ask, action.assistantPrompt));
      expect(new Set(said).size).toBe(PERSONAS.length);
    }
  });

  it('开场白保留老师要求的每一行，只多一句自我介绍', () => {
    const origin = buildOpeningGreeting('安心健康保2024');
    expect(styleGreeting(PERSONAS[0], origin)).toBe(origin);
    for (const persona of PERSONAS.slice(1)) {
      const lines = styleGreeting(persona, origin).split('\n');
      expect(lines.filter((l) => l !== persona.hello)).toEqual(origin.split('\n'));
    }
  });

  it('认不出的设置回到标准风格；提示词写明红线', () => {
    expect(getPersona(undefined).key).toBe('standard');
    expect(getPersona('不存在').key).toBe('standard');
    for (const persona of PERSONAS.slice(1)) {
      expect(buildRestylePrompt(persona)).toContain(persona.prompt!);
      expect(buildRestylePrompt(persona)).toContain('不判断能不能投保');
    }
  });
});

describe('大模型改写的话要过检查', () => {
  const { ask, assistantPrompt: origin } = TURNS.indicator;
  const keep = `**${ask.text}**`;
  const check = (text: string, customer = '我有高血压，吃药3年了') => acceptRestyled(text, ask, origin, customer);

  it('只换了语气的可以用', () => {
    expect(check(`谢谢您告诉我，吃药3年也辛苦了。再想一想：${keep}？`)).toContain(keep);
  });

  it('改了问题、问了两遍、自己加了重点的不用', () => {
    expect(check('您的血压是多少呀？')).toBeNull();
    expect(check(`${keep}？再说一遍：${keep}？`)).toBeNull();
    expect(check(`${keep}？还有**家里人有没有这个病**？`)).toBeNull();
  });

  it('说结论、评价病情、给建议、编数字的不用', () => {
    for (const bad of ['这种情况一般要加费。', '应该能保的。', '问题不大，', '您放心，', '建议您停药，', '您血压150，']) {
      expect(check(`${bad}请说说：${keep}？`), bad).toBeNull();
    }
  });

  it('收尾时漏掉确认卡片、没说只作参考的不用', () => {
    const gaps = TURNS.gaps;
    const b = `**${gaps.ask.text}**`;
    expect(acceptRestyled(`还差${b}，说完就好。`, gaps.ask, gaps.assistantPrompt, '')).toBeNull();
    expect(acceptRestyled(`还差${b}，可以在「核保要素确认卡片」里填。`, gaps.ask, gaps.assistantPrompt, '')).toBeNull();
  });
});

describe('调用模型改写', () => {
  afterEach(() => vi.unstubAllGlobals());
  const profile = { ...SEED_PROVIDERS[0], apiKey: 'test-key', chatModel: 'test-model' };
  const { ask, assistantPrompt } = TURNS.base;
  const run = (persona = getPersona('warm'), p: typeof profile | null = profile) =>
    restyleReplyWithProvider({ profile: p, persona, ask: ask as ReplyAsk, standardText: assistantPrompt, customerText: '45岁' });
  const reply = (content: string) =>
    vi.fn(async (..._args: unknown[]) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 }));

  it('标准风格和没接模型时不发请求', async () => {
    const fetchMock = reply('x');
    vi.stubGlobal('fetch', fetchMock);
    expect(await run(getPersona('standard'))).toBe(assistantPrompt);
    expect(await run(getPersona('warm'), null)).toBe(styleReply(getPersona('warm'), ask, assistantPrompt));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('合格的用模型的话，不合格或出错时用写好的话术', async () => {
    const good = `好的，45岁记下了。接着说说：**${ask.text}**？`;
    const mock = reply(good);
    vi.stubGlobal('fetch', mock);
    expect(await run()).toBe(good);
    const sent = JSON.parse((mock.mock.calls[0][1] as RequestInit).body as string);
    expect(sent.messages[0].content).toContain('你叫小暖');
    const written = styleReply(getPersona('warm'), ask, assistantPrompt);
    vi.stubGlobal('fetch', reply('您这个情况能保。'));
    expect(await run()).toBe(written);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('断网'); }));
    expect(await run()).toBe(written);
  });
});
