import type { ProductRecord } from '@/core/types';

/** 一张检查图的配色：底色铺满页面，field 是图底的点，figure 是藏在里面的字，sealInk 保证小徽记在 ground 上对比度 ≥ 4.5:1 */
export interface PlatePalette {
  ground: string;
  field: string[];
  figure: string[];
  sealInk?: string;
}

/** 图与底必须有明显的明度差，不能只靠色相区分，色觉异常的人也要看得见 */
const SAGE: PlatePalette = {
  ground: '#D5DAC4',
  field: ['#98A366', '#A9B37A', '#BBC492', '#C8CFA4', '#A0AC73', '#B2BB86'],
  figure: ['#A92617', '#BF3722', '#D24E31', '#8F1B10', '#DB6745'],
  sealInk: '#8F1B10',
};
const APRICOT: PlatePalette = {
  ground: '#F0D3BF',
  field: ['#E59A6F', '#EDB08A', '#F3C3A2', '#D98A62', '#F0BB7F', '#E8A58C'],
  figure: ['#1F5F4C', '#2F7A61', '#4A937A', '#17493B', '#6BAA8F'],
  sealInk: '#17493B',
};
const MUSTARD: PlatePalette = {
  ground: '#EBD79F',
  field: ['#D9A93A', '#E4BC58', '#CF9A2B', '#EDCB78', '#C9A04A', '#E0B24A'],
  figure: ['#5A2A4E', '#743D65', '#8F557F', '#47203D', '#A66F95'],
  sealInk: '#47203D',
};
const MAUVE: PlatePalette = {
  ground: '#DCC8D0',
  field: ['#8E6A80', '#A27D93', '#B794A8', '#7D5B70', '#AC8799', '#97738A'],
  figure: ['#EFA22A', '#F6B94F', '#FAD083', '#E9930F', '#F9DDA4'],
  sealInk: '#4A243C',
};
const ROSE: PlatePalette = {
  ground: '#E9C6BE',
  field: ['#CE9A8F', '#DBADA2', '#C48A80', '#E3BBB0', '#D3A48F', '#CFA39C'],
  figure: ['#A3161F', '#BE2A2C', '#8A0F1A', '#D2463F', '#C4382F'],
  sealInk: '#8A0F1A',
};
const FERN: PlatePalette = {
  ground: '#CBDAC9',
  field: ['#9DB79A', '#AFC6AB', '#8CAA8B', '#BFD2BA', '#A6BD9B', '#95B195'],
  figure: ['#4A1F3D', '#63304F', '#7C4666', '#381530', '#955F80'],
  sealInk: '#381530',
};

const MIST: PlatePalette = {
  ground: '#CCD8E1',
  field: ['#8FAEC4', '#A3BED0', '#B5CBDA', '#7F9FB8', '#9CB6C9', '#AEC4D3'],
  figure: ['#8F3B14', '#A94A1C', '#772E0D', '#C05E2C', '#9C421A'],
};
const LAGOON: PlatePalette = {
  ground: '#C5DAD5',
  field: ['#86B3AA', '#9BC2BA', '#AFCFC8', '#76A69C', '#92BAB1', '#A5C8C0'],
  figure: ['#6B1F4A', '#85305E', '#551539', '#9C4674', '#772650'],
};
const REED: PlatePalette = {
  ground: '#DCD9B8',
  field: ['#B9B67C', '#C6C391', '#D1CEA4', '#ABA86C', '#BFBC88', '#CBC89B'],
  figure: ['#2B3A6B', '#3D4E84', '#1F2B54', '#56679C', '#344578'],
};

const PRODUCT_PLATES: Record<string, { glyph: string; palette: PlatePalette }> = {
  'LIFE-004': { glyph: '家', palette: SAGE },
  'HEALTH-001': { glyph: '安', palette: APRICOT },
  'CI-001': { glyph: '守', palette: MUSTARD },
  'ACC-001': { glyph: '行', palette: MAUVE },
  'LIFE-005': { glyph: '福', palette: ROSE },
};

const TYPE_PALETTES: Record<string, PlatePalette> = {
  寿险: SAGE,
  健康险: APRICOT,
  重疾险: MUSTARD,
  意外险: MAUVE,
  防癌险: FERN,
};

/** 后台新增的产品没有预设图案，取名称的第一个汉字 */
export function getProductPlate(product: ProductRecord): { glyph: string; palette: PlatePalette } {
  const preset = PRODUCT_PLATES[product.code];
  if (preset) return preset;
  const firstHan = /\p{Script=Han}/u.exec(product.name)?.[0];
  return { glyph: firstHan ?? '保', palette: TYPE_PALETTES[product.productType] ?? FERN };
}

/** 医学科普按身体系统分色，键与 core/knowledgeBase 的 KNOWLEDGE_SYSTEMS 对应 */
const KNOWLEDGE_PALETTES: Record<string, PlatePalette> = {
  heart: ROSE,
  metabolism: APRICOT,
  digestive: MUSTARD,
  lung: MIST,
  kidney: LAGOON,
  women: MAUVE,
  blood: SAGE,
  mind: FERN,
  body: REED,
};

export function getKnowledgePalette(systemKey: string): PlatePalette {
  return KNOWLEDGE_PALETTES[systemKey] ?? FERN;
}

/** 「我的」每一项各有一张图，藏的字取自它自己的名字 */
const MY_PLATES = {
  records: { glyph: '记', palette: APRICOT },
  supplement: { glyph: '补', palette: ROSE },
  reminders: { glyph: '查', palette: MIST },
  family: { glyph: '家', palette: SAGE },
  notices: { glyph: '知', palette: MUSTARD },
  feedback: { glyph: '评', palette: MAUVE },
  help: { glyph: '帮', palette: LAGOON },
  version: { glyph: '新', palette: REED },
  privacy: { glyph: '私', palette: FERN },
  disclaimer: { glyph: '责', palette: APRICOT },
  consent: { glyph: '同', palette: MIST },
  clear: { glyph: '清', palette: ROSE },
} satisfies Record<string, { glyph: string; palette: PlatePalette }>;

export type MySection = keyof typeof MY_PLATES;

export function getMyPlate(section: MySection): { glyph: string; palette: PlatePalette } {
  return MY_PLATES[section];
}

export interface ConclusionPlate {
  glyph: string;
  /** 列表、图例里代表该结论的单点颜色 */
  dot: string;
  palette: PlatePalette;
}

const CONCLUSION_PLATES: Record<string, ConclusionPlate> = {
  标准体承保: {
    glyph: '标',
    dot: '#2F7A61',
    palette: {
      ground: '#C6D9C3',
      field: ['#E0C981', '#EAD89E', '#D6BC6E', '#F0E2B4', '#CDB777', '#E4D092'],
      figure: ['#155C45', '#23765A', '#3C8F71', '#0F4534', '#5CA88A'],
    },
  },
  加费承保: {
    glyph: '加',
    dot: '#DB8F16',
    palette: {
      ground: '#F3D88F',
      field: ['#E2BC62', '#EBCB7F', '#D8AE4E', '#F2DA9C', '#DDB970', '#E7C474'],
      figure: ['#9C4A08', '#B55E10', '#7E3805', '#CB751E', '#A85209'],
    },
  },
  除外责任: {
    glyph: '除',
    dot: '#D65A2B',
    palette: {
      ground: '#F1C7A4',
      field: ['#C2B384', '#CFC197', '#B5A673', '#D8CCA8', '#C7B98D', '#BCAD7B'],
      figure: ['#B33612', '#C9491D', '#DB602E', '#97290B', '#E37748'],
    },
  },
  延期承保: {
    glyph: '延',
    dot: '#6B3A5E',
    palette: {
      ground: '#DACAD9',
      field: ['#BDA3BB', '#CBB5C9', '#AF92AD', '#D8C6D7', '#C3A8B8', '#B79BB8'],
      figure: ['#4E2650', '#683A69', '#3B1A3E', '#845486', '#5A2E5B'],
    },
  },
  拒保: {
    glyph: '拒',
    dot: '#8B1F27',
    palette: {
      ground: '#D6D0C9',
      field: ['#B3A89E', '#C2B8AF', '#A3968C', '#CEC5BD', '#B6A79D', '#ABA096'],
      figure: ['#5A1119', '#741A22', '#8F282D', '#420B12', '#A33B3B'],
    },
  },
  转人工: {
    glyph: '人',
    dot: '#4A4750',
    palette: {
      ground: '#D8D9D3',
      field: ['#B7B9B1', '#C6C8C0', '#A6A9A0', '#D1D3CB', '#BBBDB0', '#AEB0A8'],
      figure: ['#2B2A2E', '#45434A', '#1C1B1F', '#5E5C64', '#37353B'],
    },
  },
};

/** 未知结论按「转人工」处理，与原结论标记的回退一致 */
export function getConclusionPlate(conclusion: string): ConclusionPlate {
  return CONCLUSION_PLATES[conclusion] ?? CONCLUSION_PLATES['转人工'];
}

/** 后台五个栏目各占一种底色 */
export const ADMIN_GROUNDS = {
  overview: SAGE.ground,
  rules: MUSTARD.ground,
  products: MAUVE.ground,
  cases: APRICOT.ground,
  knowledge: MIST.ground,
} as const;
