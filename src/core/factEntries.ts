import type { CustomerFacts } from './types';

/** 一项核保要素：field 与规则字段同名，便于和命中规则对应；label/value 是报告里的写法 */
export interface FactEntry {
  field: string;
  label: string;
  value: string;
}

/** 按《核保结论报告模版.pdf》「核保要素」的顺序与写法列出已采集的要素（不含疾病，调用方自行处理） */
export function listFactEntries(f: CustomerFacts): FactEntry[] {
  const out: FactEntry[] = [];
  const add = (field: string, label: string, value: unknown, suffix = '') => {
    if (value === undefined || value === null || value === '') return;
    out.push({ field, label, value: `${value}${suffix}` });
  };

  add('年龄', '年龄', f.age);
  add('性别', '性别', f.gender === '男' ? '男性' : f.gender === '女' ? '女性' : f.gender);
  add('职业类别', '职业类别', f.occupationClass, f.occupationName ? `（${f.occupationName}）` : '');
  add('身高', '身高', f.heightCm, 'cm');
  add('体重', '体重', f.weightKg, 'kg');
  add('BMI', 'BMI', f.bmi);
  add('吸烟', '吸烟', f.smoking);
  add('饮酒', '饮酒', f.drinking);
  add('病情等级', '等级', f.diseaseGrade);
  add('病情程度', '病情程度', f.diseaseSeverity);
  add('收缩压', '收缩压', f.systolicBp);
  add('舒张压', '舒张压', f.diastolicBp);
  add('是否服药', '服药', f.onMedication && (f.onMedication === '是' ? '服药' : '未服药'));
  add('是否有并发症', '并发症', f.hasComplications);
  add('TI-RADS分级', 'TI-RADS分级', f.tiRadsGrade);
  add('结节最大径', '结节最大径', f.noduleMaxDiameterMm, 'mm');
  add('空腹血糖', '空腹血糖', f.fastingGlucose);
  add('乙肝状态', '乙肝状态', f.hbvStatus);
  add('肝功能正常', '肝功能正常', f.liverFunctionNormal);
  add('确诊年数', '确诊年数', f.diagnosisYears === 0 ? '不到1年' : f.diagnosisYears && `${f.diagnosisYears}年`);
  add('近期复查', '近期复查', f.recentCheckNormal && (f.recentCheckNormal === '是' ? '正常' : '异常'));
  add('是否怀孕', '怀孕', f.isPregnant);
  add('孕期并发症', '孕期并发症', f.pregnancyComplications);
  add('爱好', '爱好', f.hobby);
  add('伤残等级', '伤残等级', f.disabilityGrade);
  return out;
}

/** 规则字段名换成报告与页面上的说法 */
const FIELD_LABELS: Record<string, string> = {
  是否服药: '是否服药',
  是否有并发症: '是否有并发症',
  病情等级: '病情分级',
  肝功能正常: '肝功能是否正常',
};

export function fieldLabel(field: string): string {
  return FIELD_LABELS[field] || field;
}
