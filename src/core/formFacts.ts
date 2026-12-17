import type { FormCell } from './formDocument';
import { normalizeCustomerFacts } from './normalizer';
import { describeOccupation } from './occupation';
import type { CustomerFacts } from './types';

/** 单证上的客户资料：逐格填写、带单位；没采集到的写“未提供”，不留空也不猜 */
export function listProfileCells(raw: CustomerFacts): FormCell[] {
  const f = normalizeCustomerFacts(raw);
  const or = (v: unknown, suffix = '') => (v === undefined || v === null || v === '' ? '未提供' : `${v}${suffix}`);
  return [
    { label: '年龄', value: or(f.age, ' 周岁') },
    { label: '性别', value: or(f.gender) },
    { label: '职业', value: f.occupationClass === undefined ? '未提供' : `${describeOccupation(f)}（${f.occupationClass} 类）` },
    { label: '身高', value: or(f.heightCm, ' cm') },
    { label: '体重', value: or(f.weightKg, ' kg') },
    { label: 'BMI', value: or(f.bmi) },
    { label: '吸烟', value: or(f.smoking) },
    { label: '饮酒', value: or(f.drinking) },
  ];
}

/** 健康告知：病史一项必有，其余只列采集到的 */
export function listHealthCells(raw: CustomerFacts): FormCell[] {
  const f = normalizeCustomerFacts(raw);
  const cells: FormCell[] = [
    {
      label: '既往病史',
      value: f.diseases.length > 0 ? f.diseases.join('、') : f.hasMedicalHistory === false ? '无' : '未提供',
    },
  ];
  const add = (label: string, v: unknown, suffix = '') => {
    if (v !== undefined && v !== null && v !== '') cells.push({ label, value: `${v}${suffix}` });
  };
  add('收缩压', f.systolicBp, ' mmHg');
  add('舒张压', f.diastolicBp, ' mmHg');
  add('血压分级', f.diseaseGrade, ' 级');
  add('病情程度', f.diseaseSeverity);
  add('是否服药', f.onMedication);
  add('有无并发症', f.hasComplications && (f.hasComplications === '是' ? '有' : '无'));
  add('TI-RADS 分级', f.tiRadsGrade, ' 级');
  add('结节最大径', f.noduleMaxDiameterMm, ' mm');
  add('空腹血糖', f.fastingGlucose, ' mmol/L');
  add('乙肝状态', f.hbvStatus);
  add('肝功能是否正常', f.liverFunctionNormal);
  add('确诊时间', f.diagnosisYears === 0 ? '不到 1 年' : f.diagnosisYears && `${f.diagnosisYears} 年`);
  add('近期复查', f.recentCheckNormal && (f.recentCheckNormal === '是' ? '正常' : '异常'));
  add('是否怀孕', f.isPregnant);
  add('孕期并发症', f.pregnancyComplications && (f.pregnancyComplications === '是' ? '有' : '无'));
  add('爱好', f.hobby);
  add('伤残等级', f.disabilityGrade, ' 级');
  if (f.rawAnomalies.length > 0) add('体检异常', f.rawAnomalies.join('、'));
  for (const [disease, answers] of Object.entries(f.treeAnswers)) {
    if (answers.length > 0) add(`${disease}追问`, answers.join(' → '));
  }
  return cells;
}
