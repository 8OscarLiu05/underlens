#!/usr/bin/env python3
"""
UnderLens（核镜）规则库与疾病决策树清洗融合脚本

输入（严格只读，不修改原文件）：
  1. ../Vibe Coding智能核保工具课程 -瑞泰人寿/作业参考材料/rule_export_规则清单.xlsx
  2. ../智能科技在预核保环节的应用-瑞泰人寿/作业材料.xlsx

输出（写入 underlens/data/）：
  1. data/rules_cleaned.json      - 清洗并补齐后的全量规则库（含结构化 AST）
  2. data/rules_cleaned.xlsx      - 与 rule_template_规则模版.xlsx 1:1 对齐的可导入 Excel
  3. data/disease_trees.json      - 13 种疾病医学释义、多级追问决策树及资料/出处元数据
  4. data/synonyms.json           - 疾病/枚举同义词归一化词典与 20 字段 DSL Schema
  5. data/cleaning_audit.json     - 清洗前后全量逐条差异审计报告
"""

from __future__ import annotations

import json
import re
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill

ROOT_DIR = Path(__file__).resolve().parent.parent
PARENT_DIR = ROOT_DIR.parent

RAW_RULES_XLSX = (
    PARENT_DIR
    / "Vibe Coding智能核保工具课程 -瑞泰人寿"
    / "作业参考材料"
    / "rule_export_规则清单.xlsx"
)
RAW_DISEASE_XLSX = (
    PARENT_DIR
    / "智能科技在预核保环节的应用-瑞泰人寿"
    / "作业材料.xlsx"
)
OUTPUT_DIR = ROOT_DIR / "data"

# ==============================================================================
# 1. 清洗规则映射定义（所有手工审计修正均有明确源行号和依据）
# ==============================================================================

# 1.1 严重逻辑反转修复（Excel 1-based 行号 -> 新条件表达式 + 原因）
LOGIC_REVERSAL_FIXES: dict[int, tuple[str, str]] = {
    25: (
        "年龄大于等于66",
        "原条件'年龄大于等于0 且 年龄小于等于65 -> 拒保'与描述'投保年龄大于65周岁，不符合投保要求'完全相反；对齐第680/681行修正为'年龄大于等于66'",
    ),
}

# 1.2 规则名称与核保结论/描述自相矛盾修复（Excel 1-based 行号 -> (新名称, 新描述或None, 原因)）
NAME_CONTRADICTION_FIXES: dict[int, tuple[str, str | None, str]] = {
    4: (
        "高血压2级及以上加费承保规则",
        None,
        "原名称含'拒保'，但核保结论为'加费承保'(20%)且核保描述明确为'高血压2级加费承保，加费比例20%。'",
    ),
    16: (
        "重疾险高血压2级及以上加费承保规则",
        None,
        "原名称含'拒保'，但核保结论为'加费承保'(20%)且核保描述明确为'重疾险高血压2级及以上加费承保，加费比例20%。'",
    ),
    20: (
        "重疾险高危职业拒保规则",
        None,
        "原名称含'加费'，但核保结论为'拒保'且核保描述明确为'重疾险高危职业拒保'",
    ),
}

# 描述语病微修（仅修明显错字，不改变语义）
DESC_TYPO_FIXES: dict[int, tuple[str, str]] = {
    9: (
        "BMI在27到32之间，加费承保，加费比例15%。",
        "修正错别字'中之间'->'之间'",
    ),
}

# 1.3 非标准程序员英文枚举 / slug 归一化映射
ENGLISH_ENUM_VALUE_MAP: dict[str, str] = {
    "small_three_positive": "小三阳",
    "big_three_positive": "大三阳",
    "extreme_sport": "极限运动",
    "mental_illness": "精神疾病",
    "hepatic_fibrosis": "肝纤维化",
    "focal_proliferative_glomerulonephritis": "局灶增生性肾小球肾炎",
    "mesenchymal_proliferative_glomerulonephritis": "系膜增生性肾小球肾炎",
    "crescentic_glomerulonephritis": "新月体性肾小球肾炎",
    "focal_segmental_glomerulonephritis": "局灶节段性肾小球肾炎",
}

# 1.4 审计新发现的上游错译与语义冲突修正（Excel 1-based 行号 -> (新条件, 原因)）
SEMANTIC_CORRUPTION_FIXES: dict[int, tuple[str, str]] = {
    # 肺结节/食道闭锁/脑脊骨肉瘤/乳腺癌/皮肤痣 条件被上游截断过度泛化
    50: ("疾病患有肺结节", "规则名称为'肺结节'，原条件被截断为'结节'，易误伤甲状腺/乳腺结节"),
    51: ("疾病患有肺结节", "规则名称为'肺结节'，原条件被截断为'结节'，易误伤甲状腺/乳腺结节"),
    52: ("疾病患有肺结节", "规则名称为'肺结节'，原条件被截断为'结节'，易误伤甲状腺/乳腺结节"),
    73: ("疾病患有食道闭锁", "规则名称为'食道闭锁'，原条件被截断为'闭锁'"),
    74: ("疾病患有食道闭锁", "规则名称为'食道闭锁'，原条件被截断为'闭锁'"),
    75: ("疾病患有食道闭锁", "规则名称为'食道闭锁'，原条件被截断为'闭锁'"),
    631: ("疾病患有脑脊骨肉瘤", "规则名称为'脑-脊骨肉瘤'，原条件被截断为'肉瘤'"),
    632: ("疾病患有脑脊骨肉瘤", "规则名称为'脑-脊骨肉瘤'，原条件被截断为'肉瘤'"),
    633: ("疾病患有脑脊骨肉瘤", "规则名称为'脑-脊骨肉瘤'，原条件被截断为'肉瘤'"),
    652: ("疾病患有乳腺癌", "规则名称为'乳腺癌'，原条件被截断为'癌'"),
    653: ("疾病患有乳腺癌", "规则名称为'乳腺癌'，原条件被截断为'癌'"),
    654: ("疾病患有乳腺癌", "规则名称为'乳腺癌'，原条件被截断为'癌'"),
    669: ("疾病患有皮肤痣", "规则名称为'皮肤痣'，原条件被截断为'痣'"),
    670: ("疾病患有皮肤痣", "规则名称为'皮肤痣'，原条件被截断为'痣'"),
    671: ("疾病患有皮肤痣", "规则名称为'皮肤痣'，原条件被截断为'痣'"),
    # 慢性支气管炎与普通支气管炎消歧
    67: ("疾病患有慢性支气管炎", "规则名称为'慢性支气管炎'，原条件被截断为'支气管炎'，与第47行普通支气管炎冲突"),
    68: ("疾病患有慢性支气管炎", "规则名称为'慢性支气管炎'，原条件被截断为'支气管炎'，与第48行普通支气管炎冲突"),
    69: ("疾病患有慢性支气管炎", "规则名称为'慢性支气管炎'，原条件被截断为'支气管炎'，与第49行普通支气管炎冲突"),
    # 食道静脉曲张(拒保P5) vs 腿部曲张静脉(除外P15) 致命冲突消歧
    79: ("疾病患有食道静脉曲张", "规则名称为'食道静脉曲张'，原条件泛化为'静脉曲张'"),
    80: ("疾病患有食道静脉曲张", "规则名称为'食道静脉曲张'，原条件泛化为'静脉曲张'"),
    81: ("疾病患有食道静脉曲张", "规则名称为'食道静脉曲张'，原条件泛化为'静脉曲张'，会导致下肢静脉曲张被P5规则误拒"),
    256: ("疾病患有下肢静脉曲张", "规则名称为'腿部曲张静脉'，原条件泛化为'静脉曲张'，与食道静脉曲张(P5拒保)冲突"),
    # 预激综合征被上游误译为'早产'
    194: ("疾病患有预激综合征", "上游机翻错误：'预激综合征(pre-excitation syndrome)'被错映射为'早产'"),
    195: ("疾病患有预激综合征", "上游机翻错误：'预激综合征(pre-excitation syndrome)'被错映射为'早产'"),
    196: ("疾病患有预激综合征", "上游机翻错误：'预激综合征(pre-excitation syndrome)'被错映射为'早产'"),
    # 膀胱结石泛化为'结石'
    391: ("疾病患有膀胱结石", "规则名称为'膀胱结石'，原条件过于宽泛为'结石'"),
    392: ("疾病患有膀胱结石", "规则名称为'膀胱结石'，原条件过于宽泛为'结石'"),
    # 宫颈囊肿被上游误译为'颈椎滑囊炎'
    540: ("疾病患有宫颈囊肿", "上游机翻错误：'宫颈囊肿(Cervical bursa)'被错映射为'颈椎滑囊炎'"),
    # 手足口病被上游误映射为'手部疾病'
    570: ("疾病患有手足口病", "上游映射错误：'手足口病'被错映射为'手部疾病'"),
    571: ("疾病患有手足口病", "上游映射错误：'手足口病'被错映射为'手部疾病'"),
    572: ("疾病患有手足口病", "上游映射错误：'手足口病'被错映射为'手部疾病'"),
    # 肌腱损伤与韧带损伤冲突消歧（两者核保结论不同：延期 vs 拒保）
    612: ("疾病患有肌腱损伤", "规则名称为'肌腱损伤'(延期承保P8)，原条件误写为'韧带损伤'，与第615行韧带损伤(拒保P25)冲突"),
    613: ("疾病患有肌腱损伤", "规则名称为'肌腱损伤'(延期承保P8)，原条件误写为'韧带损伤'，与第616行韧带损伤(拒保P25)冲突"),
    614: ("疾病患有肌腱损伤", "规则名称为'肌腱损伤'(延期承保P8)，原条件误写为'韧带损伤'，与第617行韧带损伤(延期承保P8)重复"),
}

# 1.5 完全同义冗余行去重清单（Excel 1-based 行号 -> (保留行号, 移入同义词表的别名, 规范病名)）
EXACT_DUPLICATE_DROPS: dict[int, tuple[int, str, str]] = {
    107: (106, "非酒精性脂肪肝(NASH)", "非酒精性脂肪性肝炎"),
    108: (111, "酒精肝", "酒精性脂肪肝"),
    109: (112, "酒精肝", "酒精性脂肪肝"),
    110: (113, "酒精肝", "酒精性脂肪肝"),
    137: (134, "胆道发育不全", "胆道闭锁"),
    138: (135, "胆道发育不全", "胆道闭锁"),
    139: (136, "胆道发育不全", "胆道闭锁"),
    444: (441, "阿尔茨海默病", "老年性痴呆"),
    445: (442, "阿尔茨海默病", "老年性痴呆"),
    446: (443, "阿尔茨海默病", "老年性痴呆"),
    579: (576, "低出生体重儿", "早产儿"),
    580: (577, "低出生体重儿", "早产儿"),
    581: (578, "低出生体重儿", "早产儿"),
    602: (599, "外伤性硬膜外血肿", "颅脑外伤"),
    603: (600, "外伤性硬膜外血肿", "颅脑外伤"),
}

# 1.6 DSL 字段 Schema（20 个确定性字段）
FIELD_SCHEMA: list[dict[str, Any]] = [
    {"name": "年龄", "category": "投保与基础", "type": "number", "unit": "岁", "operators": ["大于等于", "小于等于", "等于"]},
    {"name": "职业类别", "category": "投保与基础", "type": "number", "unit": "类(1-6)", "operators": ["大于等于", "小于等于", "等于"]},
    {"name": "BMI", "category": "投保与基础", "type": "number", "unit": "kg/m²", "operators": ["大于等于", "小于等于", "等于"]},
    {"name": "爱好", "category": "投保与基础", "type": "enum", "values": ["极限运动"], "operators": ["等于"]},
    {"name": "伤残等级", "category": "投保与基础", "type": "number", "unit": "级(1-10)", "operators": ["大于等于", "小于等于", "等于"]},
    {"name": "是否怀孕", "category": "孕产相关", "type": "boolean", "values": ["是", "否"], "operators": ["等于"]},
    {"name": "孕期并发症", "category": "孕产相关", "type": "boolean", "values": ["是", "否"], "operators": ["等于"]},
    {"name": "疾病", "category": "通用病史与状态", "type": "disease_list", "operators": ["患有"]},
    {"name": "病情等级", "category": "通用病史与状态", "type": "number", "unit": "级", "operators": ["等于", "大于等于", "小于等于"]},
    {"name": "病情程度", "category": "通用病史与状态", "type": "enum", "values": ["轻度", "中度", "重度"], "operators": ["等于"]},
    {"name": "是否服药", "category": "通用病史与状态", "type": "boolean", "values": ["是", "否"], "operators": ["等于"]},
    {"name": "是否有并发症", "category": "通用病史与状态", "type": "boolean", "values": ["是", "否"], "operators": ["等于"]},
    {"name": "确诊年数", "category": "通用病史与状态", "type": "number", "unit": "年", "operators": ["小于等于", "大于等于", "等于"]},
    {"name": "收缩压", "category": "专项医学指标", "type": "number", "unit": "mmHg", "operators": ["大于等于", "小于等于", "等于"]},
    {"name": "舒张压", "category": "专项医学指标", "type": "number", "unit": "mmHg", "operators": ["大于等于", "小于等于", "等于"]},
    {"name": "TI-RADS分级", "category": "专项医学指标", "type": "number", "unit": "级", "operators": ["等于", "大于等于", "小于等于"]},
    {"name": "结节最大径", "category": "专项医学指标", "type": "number", "unit": "mm", "operators": ["小于等于", "大于等于", "等于"]},
    {"name": "空腹血糖", "category": "专项医学指标", "type": "number", "unit": "mmol/L", "operators": ["小于等于", "大于等于", "等于"]},
    {"name": "乙肝状态", "category": "专项医学指标", "type": "enum", "values": ["小三阳", "大三阳", "病毒携带者"], "operators": ["等于"]},
    {"name": "肝功能正常", "category": "专项医学指标", "type": "boolean", "values": ["是", "否"], "operators": ["等于"]},
]

FIELD_TYPE_MAP = {f["name"]: f["type"] for f in FIELD_SCHEMA}

CLAUSE_RE = re.compile(r"^([^\s]+?)(大于等于|小于等于|患有|等于)(.+)$")


def parse_dsl(expr: str) -> dict[str, Any]:
    """将标准化自然语言规则条件解析为确定性 AST，遇到无法解析子句立即抛异常。"""
    expr = expr.strip()
    has_and = "且" in expr
    has_or = "或" in expr
    if has_and and has_or:
        raise ValueError(f"发现混合 且/或 逻辑，需要显式分组: {expr}")

    logic = "OR" if has_or else "AND"
    sep = "或" if has_or else "且"
    raw_clauses = [c.strip() for c in expr.split(sep) if c.strip()]
    if not raw_clauses:
        raise ValueError(f"空条件表达式: {expr}")

    clauses = []
    for raw_c in raw_clauses:
        m = CLAUSE_RE.match(raw_c)
        if not m:
            raise ValueError(f"无法解析条件子句: {raw_c!r} (原式: {expr!r})")
        field, op, val_str = m.group(1), m.group(2), m.group(3).strip()
        if field not in FIELD_TYPE_MAP:
            raise ValueError(f"未知字段: {field!r} (原式: {expr!r})")
        ftype = FIELD_TYPE_MAP[field]
        val: Any = val_str
        if ftype == "number":
            val = float(val_str) if "." in val_str else int(val_str)
        clauses.append({
            "field": field,
            "operator": op,
            "value": val,
            "value_type": ftype,
        })

    return {"logic": logic, "clauses": clauses}


def clean_condition_expression(row_no: int, raw_cond: str, audit_events: list[dict[str, Any]]) -> tuple[str, list[str]]:
    """对单条规则的条件表达式执行清洗，返回 (清洗后条件, 清洗标签列表)。"""
    cond = str(raw_cond or "").strip()
    tags: list[str] = []

    # 1) 逻辑反转修复
    if row_no in LOGIC_REVERSAL_FIXES:
        new_cond, reason = LOGIC_REVERSAL_FIXES[row_no]
        audit_events.append({
            "category": "logic_reversal",
            "excel_row": row_no,
            "field": "命中条件*",
            "before": cond,
            "after": new_cond,
            "reason": reason,
        })
        cond = new_cond
        tags.append("logic_reversal_fixed")

    # 2) 语义错译与冲突消歧修复
    if row_no in SEMANTIC_CORRUPTION_FIXES:
        new_cond, reason = SEMANTIC_CORRUPTION_FIXES[row_no]
        audit_events.append({
            "category": "semantic_fix",
            "excel_row": row_no,
            "field": "命中条件*",
            "before": cond,
            "after": new_cond,
            "reason": reason,
        })
        cond = new_cond
        tags.append("semantic_fixed")

    # 3) 剥离 disease_ 前缀
    if "disease_" in cond:
        before = cond
        cond = cond.replace("disease_", "")
        audit_events.append({
            "category": "disease_prefix",
            "excel_row": row_no,
            "field": "命中条件*",
            "before": before,
            "after": cond,
            "reason": "剥离非标准 'disease_' 编程前缀",
        })
        tags.append("disease_prefix_stripped")

    # 4) 清洗非标准英文枚举/slug（并去重类似 '疾病患有肝纤维化或疾病患有肝纤维化' 的冗余 OR 子句）
    before_eng = cond
    replaced_tokens: list[str] = []
    for eng, zh in ENGLISH_ENUM_VALUE_MAP.items():
        if eng in cond:
            cond = cond.replace(eng, zh)
            replaced_tokens.append(f"{eng}->{zh}")
    if replaced_tokens:
        # 折叠因替换产生的重复 OR 子句（如 R118/R119: 疾病患有肝纤维化或疾病患有hepatic_fibrosis）
        if "或" in cond and "且" not in cond:
            parts = [p.strip() for p in cond.split("或") if p.strip()]
            dedup_parts = list(dict.fromkeys(parts))
            cond = " 或 ".join(dedup_parts) if len(dedup_parts) > 1 else dedup_parts[0]
        audit_events.append({
            "category": "english_slug",
            "excel_row": row_no,
            "field": "命中条件*",
            "before": before_eng,
            "after": cond,
            "reason": f"英文枚举/slug 规范化为标准中文实体 ({', '.join(replaced_tokens)})",
        })
        tags.append("english_slug_normalized")

    return cond, tags


def normalize_rate(val: Any) -> float | int | None:
    s = str(val or "").strip().rstrip("%")
    if not s:
        return None
    v = float(s)
    return int(v) if v.is_integer() else v


def normalize_int(val: Any) -> int | None:
    s = str(val or "").strip()
    if not s:
        return None
    return int(float(s))


def extract_alias_from_rule_name(rule_name: str) -> str | None:
    """从类似 '肝囊肿-Intrahepatic Cyst-医疗' 的规则名称中抽取中文病名别名。"""
    if "-" not in rule_name:
        return None
    prefix = rule_name.split("-")[0].strip()
    # 过滤掉险种/通用词前缀，只保留明确病名
    if not prefix or len(prefix) < 2 or len(prefix) > 18:
        return None
    if any(k in prefix for k in ("规则", "拒保", "加费", "除外", "意外险", "重疾险", "健康险", "寿险")):
        return None
    return prefix


# ==============================================================================
# 2. 解析 作业材料.xlsx（13 种疾病精细追问决策树）
# ==============================================================================

def map_result_text_to_conclusion(raw_text: str, insurance_type: str, context_hint: str = "") -> dict[str, Any]:
    """将作业材料.xlsx 的自然语言核保结论映射为标准枚举，同时保留完整特约文案。"""
    text = str(raw_text or "").strip()
    if not text:
        return {"conclusion": "转人工", "raw_text": "", "exclusion_note": "", "needs_manual_review": True}

    if text == "按照现症处理":
        return {"conclusion": "REDIRECT_ACTIVE", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}

    # 针对医疗险列汇总文案做结合上下文分支的精准判定
    if insurance_type == "健康险" and "单次发病5年内特约" in text:
        # 过敏性紫癜医疗险
        if "肾功能异常" in context_hint:
            return {"conclusion": "拒保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}
        if "现症" in context_hint:
            return {"conclusion": "延期承保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}
        if "未累及肾=否" in context_hint:
            return {"conclusion": "转人工", "raw_text": text, "exclusion_note": "", "needs_manual_review": True}
        return {"conclusion": "除外责任", "raw_text": text, "exclusion_note": "过敏性紫癜及紫癜性肾炎（5年内）；5年以上标准体", "needs_manual_review": False}

    if insurance_type == "健康险" and "单侧肾积水特约" in text:
        return {"conclusion": "除外责任", "raw_text": text, "exclusion_note": "肾积水、引起肾积水的原发性疾病及并发症（感染、肾功能衰竭）", "needs_manual_review": False}

    if insurance_type == "健康险" and "现症延期到排除严重疾病" in text:
        if "简单囊肿|是" in context_hint:
            return {"conclusion": "标准体承保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}
        if "多囊肾病" in context_hint:
            return {"conclusion": "拒保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}
        return {"conclusion": "转人工", "raw_text": text, "exclusion_note": "", "needs_manual_review": True}

    if insurance_type == "健康险" and "窦性心动过速病因是正常生理反应" in text:
        if "否" in context_hint or "＜ 100" in context_hint:
            return {"conclusion": "标准体承保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}
        return {"conclusion": "加费承保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}

    if insurance_type == "健康险" and text == "现症需延期，既往症通常标体":
        return {"conclusion": "延期承保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}

    # 常规关键词判定
    if "无法承保" in text and "除外" not in text:
        return {"conclusion": "拒保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}
    if "人工核保" in text or "提交详细病史" in text:
        return {"conclusion": "转人工", "raw_text": text, "exclusion_note": "", "needs_manual_review": True}
    if "延期" in text:
        return {"conclusion": "延期承保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}
    if "除外" in text:
        return {"conclusion": "除外责任", "raw_text": text, "exclusion_note": text, "needs_manual_review": False}
    if "加费" in text:
        return {"conclusion": "加费承保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}
    if "标体" in text:
        return {"conclusion": "标准体承保", "raw_text": text, "exclusion_note": "", "needs_manual_review": False}

    return {"conclusion": "转人工", "raw_text": text, "exclusion_note": "", "needs_manual_review": True}


# 13 种疾病所需核保资料清单与权威科普来源元数据（支撑业务课件 Slide 31 要求）
DISEASE_METADATA: dict[str, dict[str, Any]] = {
    "支气管扩张": {
        "required_docs": ["胸部高分辨率 CT (HRCT) 报告", "肺功能检查报告（含 FEV1 预计值）", "近 1–2 年呼吸内科门诊/住院病历"],
        "missing_impact": "若缺失胸部 CT 或肺功能报告，核保员无法评估病变累及肺叶范围与肺通气受损程度，通常将转为人工核保或延期处理。",
        "authority_source": "中华医学会呼吸病学分会感染学组等《中国成人支气管扩张症诊断与治疗专家共识》，中华结核和呼吸杂志 2021年44卷4期",
        "authority_url": "https://rs.yiigle.com/cmaid/1314888",
        "updated_at": "2026-12",
    },
    "咽峡炎": {
        "required_docs": ["门诊病历记录（注明已治愈及最近发作时间）"],
        "missing_impact": "若处于急性发病期或未提供痊愈证明，医疗险可能延期至痊愈后评估。",
        "authority_source": "中华医学会儿科学分会感染学组等《疱疹性咽峡炎诊断及治疗专家共识（2019年版）》，中华儿科杂志 2019年57卷3期",
        "authority_url": "https://www.medsci.cn/guideline/show_article.do?id=f0dae1c001e358a0",
        "updated_at": "2026-12",
    },
    "肠息肉": {
        "required_docs": ["电子纤维结肠镜检查报告", "息肉切除手术记录及病理活检报告", "术后复查肠镜报告（多发/复发性必备）"],
        "missing_impact": "肠息肉核保高度依赖病理性质（炎性/增生性/腺瘤性/恶变倾向）；若缺失病理报告或未切除，通常直接延期或转人工核保。",
        "authority_source": "国家癌症中心《中国结直肠癌筛查与早诊早治指南（2020，北京）》，中国肿瘤 2021年30卷1期",
        "authority_url": "http://www.chinaoncology.cn/zgzl8/ch/reader/view_abstract.aspx?file_no=A202101001&flag=1",
        "updated_at": "2026-12",
    },
    "肛裂": {
        "required_docs": ["肛肠科门诊病历或手术出院小结（注明是否合并肛瘘）"],
        "missing_impact": "若未说明是否已痊愈或合并肛瘘，医疗险一般对肛肠相关治疗责任作除外处理。",
        "authority_source": "中国医师协会肛肠医师分会《肛裂临床诊治中国专家共识（2021版）》，中华胃肠外科杂志 2021年24卷12期",
        "authority_url": "https://rs.yiigle.com/cmaid/1345233",
        "updated_at": "2026-12",
    },
    "肝内钙化斑": {
        "required_docs": ["腹部超声（肝胆脾彩超）报告", "肝功能血检报告（可选，用于排除肝内胆管结石或活动性肝病）"],
        "missing_impact": "需通过超声明确为单纯良性钙化灶而非肝内胆管结石或占位性病变；报告不全时需复查超声。",
        "authority_source": "中国医师协会超声医师分会《腹部超声检查指南》，人民军医出版社 2013年",
        "authority_url": "",
        "updated_at": "2026-12",
    },
    "窦性心动过速": {
        "required_docs": ["12 导联常规心电图或 24 小时动态心电图（Holter）报告", "甲状腺功能检查（排查甲亢继发）", "心脏彩超（心率持续 >100 次/分时建议提供）"],
        "missing_impact": "若无心电图及病因排查记录，难以区分生理性应激与器质性/内分泌性心动过速，可能触发加费或延期。",
        "authority_source": "默沙东诊疗手册（专业版）：不适当窦性心动过速综合征",
        "authority_url": "https://www.msdmanuals.cn/professional/cardiovascular-disorders/specific-cardiac-arrhythmias/syndrome-of-inappropriate-sinus-tachycardia",
        "updated_at": "2026-12",
    },
    "不完全左束支传导阻滞": {
        "required_docs": ["12 导联心电图报告", "心脏超声（排除器质性心脏病与心肌病）"],
        "missing_impact": "若未排除基础器质性心脏病，核保可能要求补充心脏超声与心内科复查结论。",
        "authority_source": "中华医学会心电生理和起搏分会等《心动过缓和传导异常患者的评估与管理中国专家共识2020》，中华心律失常学杂志 2021年25卷3期",
        "authority_url": "https://rs.yiigle.com/cmaid/1327650",
        "updated_at": "2026-12",
    },
    "脑中风": {
        "required_docs": ["头颅 CT/MRI 影像报告", "神经内科出院小结及出院后随访病历", "血管评估及后遗症康复评估报告"],
        "missing_impact": "脑中风属于高风险心脑血管既往史，寿险/重疾/医疗险常规无法承保；防癌险需提供明确诊断排除脑肿瘤。",
        "authority_source": "中华医学会神经病学分会《中国急性缺血性卒中诊治指南2023》，中华神经科杂志 2024年（链接为解读）",
        "authority_url": "https://search.napstic.cn/literature/periodical/010zgzzzz202408013",
        "updated_at": "2026-12",
    },
    "肾囊肿": {
        "required_docs": ["双肾超声或肾脏增强 CT 报告（需明确囊肿数量、最大直径及 Bosniak 分型）", "肾功能（肌酐/尿素氮）及尿常规检查报告"],
        "missing_impact": "若报告未写明单侧囊肿数量、最大直径或未排除多囊肾/复杂囊肿，无法按简单囊肿标体通过，将转为人工核保或延期。",
        "authority_source": "中华医学会泌尿外科学分会等《中国泌尿外科和男科疾病诊断治疗指南（2022版）》肾脏囊性疾病章，科学出版社",
        "authority_url": "https://book.sciencereading.cn/shop/book/Booksimple/show.do?id=BEB5E958AE8FD024FE053020B0A0A8C10000",
        "updated_at": "2026-12",
    },
    "肾积水": {
        "required_docs": ["双肾及输尿管超声或泌尿系 CTU 报告（明确单/双侧及梗阻病因）", "肾功能及尿常规报告", "泌尿外科门诊/手术治疗记录"],
        "missing_impact": "未明确梗阻病因（如结石/狭窄）及单双侧受累情况时，难以给出除外或加费结论，通常延期至病因明确。",
        "authority_source": "默沙东诊疗手册（大众版）：尿路梗阻",
        "authority_url": "https://www.msdmanuals.cn/home/urinary-tract-disorders/obstruction-of-the-urinary-tract/urinary-tract-obstruction",
        "updated_at": "2026-12",
    },
    "尿道炎": {
        "required_docs": ["尿常规检查报告", "门诊诊疗记录（注明是否已治愈及是否伴反复尿路感染）"],
        "missing_impact": "现症未愈期间医疗险一般需延期，治愈后提供正常尿常规复查单即可按既往症评估。",
        "authority_source": "尿路感染诊断与治疗中国专家共识编写组《尿路感染诊断与治疗中国专家共识（2015版）》，中华泌尿外科杂志 2015年36卷4期",
        "authority_url": "",
        "updated_at": "2026-12",
    },
    "过敏性紫癜": {
        "required_docs": ["近 1–2 年多次尿常规（重点看尿蛋白/潜血）及肾功能报告", "风湿免疫科/血液科或儿科确诊与随访病历"],
        "missing_impact": "过敏性紫癜核保核心是确认是否累及肾脏（紫癜性肾炎）及肾功能恢复时长；缺失尿常规随访报告将转人工或延期。",
        "authority_source": "中华医学会儿科学分会免疫学组等《儿童过敏性紫癜循证诊治建议》，中华儿科杂志 2013年51卷7期",
        "authority_url": "",
        "updated_at": "2026-12",
    },
    "白血病": {
        "required_docs": ["骨髓穿刺细胞学及病理分型报告", "血液科完整住院诊疗记录与随访血常规"],
        "missing_impact": "白血病为恶性血液系统肿瘤，常规健康险/寿险/重疾险/防癌险均无法承保。",
        "authority_source": "国家卫生健康委《成人急性髓系白血病诊疗规范（2018年版）》",
        "authority_url": "https://www.medsci.cn/guideline/show_article.do?id=6ea421c001680353",
        "updated_at": "2026-12",
    },
}


def clean_question_text(q: str, audit_events: list[dict[str, Any]], row_no: int) -> str:
    q = str(q or "").strip()
    if q.startswith("无 并发症"):
        fixed = "是否有并发症（腰痛、血尿、蛋白尿和泌尿系统感染等）"
        audit_events.append({
            "category": "disease_tree_ux_fix",
            "excel_row": row_no,
            "field": "问题三(作业材料.xlsx)",
            "before": q,
            "after": fixed,
            "reason": "消除双重否定歧义（原问题'无 并发症'配选项'无/有'易误导，结合结论确认'无'=无并发症、'有'=有并发症）",
        })
        return fixed
    # 清理多余空格
    q_norm = re.sub(r"\s+", " ", q)
    return q_norm


def parse_disease_trees(audit_events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    wb = openpyxl.load_workbook(RAW_DISEASE_XLSX, data_only=True)
    ws = wb.active
    raw_rows = list(ws.iter_rows(values_only=True))

    # Row 1: 表名映射; Row 2: 字段中文头; Row 3..37: 实际数据（含合并单元格导致的 None 向下继承）
    filled_rows: list[tuple[int, list[str]]] = []
    cur_cat = ""
    cur_disease = ""
    cur_def = ""
    cur_q1 = ""
    cur_a1 = ""
    cur_q2 = ""
    cur_a2 = ""
    cur_q3 = ""

    for excel_row, r in enumerate(raw_rows[2:], start=3):
        vals = [("" if c is None else str(c).strip()) for c in r]
        if not any(vals):
            continue

        if vals[0]:
            cur_cat = vals[0]
        if vals[1]:
            cur_disease = vals[1]
            cur_def = vals[2]
            # 切换疾病时重置所有问题状态
            cur_q1 = cur_a1 = cur_q2 = cur_a2 = cur_q3 = ""

        # Q1/A1
        if vals[3]:
            cur_q1 = vals[3]
            cur_a1 = ""
            cur_q2 = cur_a2 = cur_q3 = ""
        if vals[4]:
            cur_a1 = vals[4]
            cur_q2 = cur_a2 = cur_q3 = ""

        # Q2/A2
        if vals[5]:
            cur_q2 = vals[5]
            cur_a2 = ""
            cur_q3 = ""
        if vals[6]:
            cur_a2 = vals[6]
            cur_q3 = ""

        # Q3/A3
        if vals[7]:
            cur_q3 = vals[7]
        a3 = vals[8]

        # 修正描述中的双句号等细微瑕疵
        clean_def = cur_def.replace("。。", "。")
        if clean_def != cur_def and vals[1]:
            audit_events.append({
                "category": "disease_tree_typo",
                "excel_row": excel_row,
                "field": "释义(作业材料.xlsx)",
                "before": cur_def[-10:],
                "after": clean_def[-10:],
                "reason": "去除末尾多余重复句号",
            })

        filled_rows.append((
            excel_row,
            [
                cur_cat,
                cur_disease,
                clean_def,
                cur_q1,
                cur_a1,
                cur_q2,
                cur_a2,
                cur_q3 if a3 else "",
                a3,
                vals[9],
                vals[10],
                vals[11],
                vals[12],
            ],
        ))

    # 按疾病聚合构建树
    grouped: dict[str, dict[str, Any]] = {}
    for excel_row, row in filled_rows:
        cat, raw_name, definition, q1, a1, q2, a2, q3, a3, r_life, r_ci, r_med, r_cancer = row
        # 拆分 "中文名-English Name"
        parts = re.split(r"\s*-\s*", raw_name, maxsplit=1)
        zh_name = parts[0].strip()
        en_name = parts[1].strip() if len(parts) > 1 else ""

        if zh_name not in grouped:
            meta = DISEASE_METADATA.get(zh_name, {})
            grouped[zh_name] = {
                "disease_id": f"DT-{len(grouped) + 1:02d}",
                "category": cat,
                "name": zh_name,
                "english_name": en_name,
                "raw_name": raw_name,
                "definition": definition,
                "has_decision_tree": False,
                "required_docs": meta.get("required_docs", []),
                "missing_impact": meta.get("missing_impact", ""),
                "authority_source": meta.get("authority_source", "瑞泰人寿核保实务知识库"),
                "authority_url": meta.get("authority_url", ""),
                "updated_at": meta.get("updated_at", "2026-03"),
                "direct_results": None,
                "tree": None,
                "branches": [],
            }

        ctx_hint = "|".join(filter(None, [a1, a2, a3, "现症" if (q1 and "现症" in q1 and a1 == "是") else "", "未累及肾=否" if ("未累及肾" in q2 and a2 == "否") else ""]))
        results_obj = {
            "寿险": map_result_text_to_conclusion(r_life, "寿险", ctx_hint),
            "重疾险": map_result_text_to_conclusion(r_ci, "重疾险", ctx_hint),
            "健康险": map_result_text_to_conclusion(r_med, "健康险", ctx_hint),
            "防癌险": map_result_text_to_conclusion(r_cancer, "防癌险", ctx_hint),
        }

        if not q1:
            grouped[zh_name]["direct_results"] = results_obj
        else:
            grouped[zh_name]["has_decision_tree"] = True
            clean_q1 = clean_question_text(q1, audit_events, excel_row)
            clean_q2 = clean_question_text(q2, audit_events, excel_row) if q2 else ""
            clean_q3 = clean_question_text(q3, audit_events, excel_row) if q3 else ""
            grouped[zh_name]["branches"].append({
                "excel_row": excel_row,
                "path": [
                    step
                    for step in [
                        {"level": 1, "question": clean_q1, "answer": a1} if clean_q1 and a1 else None,
                        {"level": 2, "question": clean_q2, "answer": a2} if clean_q2 and a2 else None,
                        {"level": 3, "question": clean_q3, "answer": a3} if clean_q3 and a3 else None,
                    ]
                    if step is not None
                ],
                "results": results_obj,
            })

    # 将 branches 组装为前端/状态机可直接遍历的嵌套树结构
    for d in grouped.values():
        if not d["has_decision_tree"]:
            continue
        root_q = d["branches"][0]["path"][0]["question"]
        root: dict[str, Any] = {"question": root_q, "level": 1, "options": []}

        def insert_branch(node: dict[str, Any], path: list[dict[str, Any]], results: dict[str, Any]) -> None:
            step = path[0]
            opt = next((o for o in node["options"] if o["label"] == step["answer"]), None)
            if opt is None:
                opt = {"label": step["answer"]}
                node["options"].append(opt)
            if len(path) == 1:
                # 检查是否为支气管扩张 R4 的 "按照现症处理" 跳转节点
                if results["寿险"]["conclusion"] == "REDIRECT_ACTIVE":
                    opt["redirect_to_answer"] = "是"
                    opt["redirect_note"] = "非单纯既往史或距末次发作未满5年，按现症支气管扩张进入程度评估"
                else:
                    opt["results"] = results
            else:
                next_step = path[1]
                if "next" not in opt:
                    opt["next"] = {"question": next_step["question"], "level": next_step["level"], "options": []}
                insert_branch(opt["next"], path[1:], results)

        for br in d["branches"]:
            insert_branch(root, br["path"], br["results"])
        d["tree"] = root

    return list(grouped.values())


# ==============================================================================
# 3. 补齐 683 条底盘中缺失的 3 种疾病（肠息肉、肝内钙化斑、不完全左束支传导阻滞）
# ==============================================================================

SUPPLEMENT_RULES: list[dict[str, Any]] = [
    # 肝内钙化斑（作业材料.xlsx 寿/重疾/医疗均标体承保）
    {
        "rule_name": "肝内钙化斑-Calcified plaques in the liver-寿险",
        "product_type": "寿险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有肝内钙化斑",
        "conclusion": "标准体承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "单纯良性肝内钙化斑，寿险标准体承保（来源：作业材料.xlsx 补齐）。",
    },
    {
        "rule_name": "肝内钙化斑-Calcified plaques in the liver-重疾",
        "product_type": "重疾险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有肝内钙化斑",
        "conclusion": "标准体承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "单纯良性肝内钙化斑，重疾险标准体承保（来源：作业材料.xlsx 补齐）。",
    },
    {
        "rule_name": "肝内钙化斑-Calcified plaques in the liver-医疗",
        "product_type": "健康险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有肝内钙化斑",
        "conclusion": "标准体承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "单纯良性肝内钙化斑，健康险/医疗险标准体承保（来源：作业材料.xlsx 补齐）。",
    },
    # 不完全左束支传导阻滞（作业材料.xlsx 寿/重疾/医疗均标体承保）
    {
        "rule_name": "不完全左束支传导阻滞-Incomplete Left Bundle Branch Block-寿险",
        "product_type": "寿险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有不完全左束支传导阻滞",
        "conclusion": "标准体承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "排除器质性心脏病的不完全左束支传导阻滞，寿险标准体承保（来源：作业材料.xlsx 补齐）。",
    },
    {
        "rule_name": "不完全左束支传导阻滞-Incomplete Left Bundle Branch Block-重疾",
        "product_type": "重疾险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有不完全左束支传导阻滞",
        "conclusion": "标准体承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "排除器质性心脏病的不完全左束支传导阻滞，重疾险标准体承保（来源：作业材料.xlsx 补齐）。",
    },
    {
        "rule_name": "不完全左束支传导阻滞-Incomplete Left Bundle Branch Block-医疗",
        "product_type": "健康险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有不完全左束支传导阻滞",
        "conclusion": "标准体承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "排除器质性心脏病的不完全左束支传导阻滞，健康险/医疗险标准体承保（来源：作业材料.xlsx 补齐）。",
    },
    # 肠息肉（优先走精细追问树；若未提供切除/病理信息则兜底延期承保）
    {
        "rule_name": "肠息肉-Intestinal Polyp-寿险（兜底）",
        "product_type": "寿险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有肠息肉",
        "conclusion": "延期承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "肠息肉未提供手术切除与病理结果时兜底延期；完整回答追问树可按良性单发标体/复发除外或拒保精细判定（来源：作业材料.xlsx 补齐）。",
    },
    {
        "rule_name": "肠息肉-Intestinal Polyp-重疾（兜底）",
        "product_type": "重疾险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有肠息肉",
        "conclusion": "延期承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "肠息肉未提供手术切除与病理结果时兜底延期；完整回答追问树可按良性单发标体/多发复发除外癌症或拒保精细判定（来源：作业材料.xlsx 补齐）。",
    },
    {
        "rule_name": "肠息肉-Intestinal Polyp-医疗（兜底）",
        "product_type": "健康险",
        "rule_type": "核保规则",
        "priority": 15,
        "condition_expr": "疾病患有肠息肉",
        "conclusion": "延期承保",
        "extra_rate": None,
        "exclusion_parts": "",
        "defer_months": None,
        "description": "肠息肉未提供手术切除与病理结果时兜底延期；完整回答追问树可按良性单发标体/多发复发除外相关治疗责任精细判定（来源：作业材料.xlsx 补齐）。",
    },
]


# ==============================================================================
# 4. 导出与 rule_template_规则模版.xlsx 1:1 对齐的 Excel
# ==============================================================================

TEMPLATE_HEADERS = [
    "规则名称*",
    "适用产品类型*",
    "规则类型",
    "优先级",
    "命中条件*",
    "核保结论*",
    "加费比例(%)",
    "除外部位",
    "延期月数",
    "核保描述",
]
TEMPLATE_HINTS = [
    "必填，规则名称",
    "必填，寿险/健康险/重疾险/意外险",
    "投保规则/核保规则",
    "数字，默认10，越小优先级越高",
    '必填，自然语言描述，多条件用"且"(AND)或"或"(OR)连接。如: 疾病患有高血压 且 病情等级等于3',
    "必填，标准体承保/加费承保/除外责任/延期承保/拒保",
    "加费承保时填写，如20表示20%",
    "除外责任时填写，逗号分隔，如: 左肾,右肾",
    "延期承保时填写，月数",
    "核保描述，展示给用户的说明文字",
]


def export_cleaned_xlsx(rules: list[dict[str, Any]], out_path: Path) -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "规则导入模板"

    header_fill = PatternFill("solid", fgColor="1E3A5F")
    header_font = Font(bold=True, color="FFFFFF")
    hint_fill = PatternFill("solid", fgColor="EEF2F7")
    hint_font = Font(italic=True, color="4B5563", size=9)

    ws.append(TEMPLATE_HEADERS)
    for col_idx in range(1, len(TEMPLATE_HEADERS) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")

    ws.append(TEMPLATE_HINTS)
    for col_idx in range(1, len(TEMPLATE_HINTS) + 1):
        cell = ws.cell(row=2, column=col_idx)
        cell.fill = hint_fill
        cell.font = hint_font

    for r in rules:
        ws.append([
            r["rule_name"],
            r["product_type"],
            r["rule_type"],
            r["priority"],
            r["condition_expr"],
            r["conclusion"],
            "" if r["extra_rate"] is None else r["extra_rate"],
            r["exclusion_parts"],
            "" if r["defer_months"] is None else r["defer_months"],
            r["description"],
        ])

    col_widths = [38, 14, 12, 10, 46, 14, 14, 28, 12, 46]
    for i, w in enumerate(col_widths, start=1):
        ws.column_dimensions[openpyxl.utils.get_column_letter(i)].width = w

    ws.freeze_panes = "A3"
    wb.save(out_path)


# ==============================================================================
# 5. 主流程
# ==============================================================================

def main() -> None:
    if not RAW_RULES_XLSX.exists():
        raise FileNotFoundError(f"未找到原始规则表: {RAW_RULES_XLSX}")
    if not RAW_DISEASE_XLSX.exists():
        raise FileNotFoundError(f"未找到原始疾病追问表: {RAW_DISEASE_XLSX}")

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    wb = openpyxl.load_workbook(RAW_RULES_XLSX, data_only=True)
    ws = wb.active
    raw_rows = list(ws.iter_rows(values_only=True))[2:]  # 跳过表头行(1)和填写说明行(2)
    assert len(raw_rows) == 683, f"期望 683 条原始规则，实际读取 {len(raw_rows)} 条"

    audit_events: list[dict[str, Any]] = []
    cleaned_rules: list[dict[str, Any]] = []
    disease_synonyms: dict[str, str] = {}

    # 预置高频同义词与英文 slug 映射
    disease_synonyms.update({
        # 英文 slug & 常见缩写
        "mental_illness": "精神疾病",
        "hepatic_fibrosis": "肝纤维化",
        "liver fibrosis": "肝纤维化",
        "focal_proliferative_glomerulonephritis": "局灶增生性肾小球肾炎",
        "mesenchymal_proliferative_glomerulonephritis": "系膜增生性肾小球肾炎",
        "crescentic_glomerulonephritis": "新月体性肾小球肾炎",
        "focal_segmental_glomerulonephritis": "局灶节段性肾小球肾炎",
        # 体检报告常见表述 & 规范医学简称别名
        # 规则库写“乙型病毒性肝炎”，客户与其他规则都说“乙肝”，是同一种病
        "乙型病毒性肝炎": "乙肝",
        "轻至中度脂肪肝": "脂肪肝",
        "轻度脂肪肝": "脂肪肝",
        "中度脂肪肝": "脂肪肝",
        "重度脂肪肝": "脂肪肝",
        "巴雷特氏综合症": "Barrett食管",
        "巴瑞特氏食道症": "Barrett食管",
        "巴雷特食管": "Barrett食管",
        "异常心电图-ST段改变": "ST段改变",
        "异常心电图-T波改变": "T波改变",
        "食管静脉曲张": "食道静脉曲张",
        "腿部曲张静脉": "下肢静脉曲张",
        "腿部静脉曲张": "下肢静脉曲张",
        "脑中风": "缺血性脑卒中",
        "脑梗死": "缺血性脑卒中",
        "脑梗塞": "缺血性脑卒中",
        "痛风": "高尿酸血症",
        "多囊肾": "多囊肾病",
        "糖尿病1型": "糖尿病",
        "糖尿病2型": "糖尿病",
        "2型糖尿病": "糖尿病",
        "二型糖尿病": "糖尿病",
        "甲减": "甲状腺功能减退",
        "甲亢": "甲状腺功能亢进",
        "抑郁": "抑郁症",
        "结肠息肉": "肠息肉",
        "直肠息肉": "肠息肉",
        "肠道息肉": "肠息肉",
        "小三阳": "乙肝",
        "大三阳": "乙肝",
        # 对话中的常见叫法（只收同义说法；“肺癌”这类归类关系见 src/core/diseaseVocabulary.ts）
        "乙型肝炎": "乙肝",
        "乙肝携带者": "乙肝病毒携带者",
        "甲型肝炎": "甲型病毒性肝炎",
        "丙型肝炎": "丙肝",
        "丙型病毒性肝炎": "丙肝",
        "丁型肝炎": "丁型病毒性肝炎",
        "中风": "缺血性脑卒中",
        "脑卒中": "缺血性脑卒中",
        "脑梗": "缺血性脑卒中",
        "心梗": "急性心肌梗死",
        "急性心梗": "急性心肌梗死",
        "心肌梗死": "急性心肌梗死",
        "急性心肌梗塞": "急性心肌梗死",
        "红斑狼疮": "系统性红斑狼疮",
        "慢阻肺": "慢性阻塞性肺疾病",
        "慢支": "慢性支气管炎",
        "肺大泡": "肺大疱",
        "咳血": "咯血",
        "癌症": "癌症史",
        "恶性肿瘤": "癌症史",
        "甲癌": "甲状腺癌",
        "乳癌": "乳腺癌",
        "血癌": "白血病",
        "血压高": "高血压",
        "血压偏高": "高血压",
        "高脂血症": "高血脂",
        "血脂异常": "高血脂",
        "血脂高": "高血脂",
        "血脂偏高": "高血脂",
        "高尿酸": "高尿酸血症",
        "尿酸高": "高尿酸血症",
        "尿酸偏高": "高尿酸血症",
        "一型糖尿病": "1型糖尿病",
        "精神病": "精神疾病",
        "羊癫疯": "癫痫",
        "帕金森": "帕金森病",
        "精神分裂": "精神分裂症",
        "克罗恩": "克罗恩病",
        "阿尔茨海默症": "老年性痴呆",
        "阿尔兹海默症": "老年性痴呆",
        "阿尔兹海默病": "老年性痴呆",
        "脑外伤": "颅脑外伤",
        "牛皮癣": "银屑病",
        "乳腺纤维瘤": "乳腺纤维腺瘤",
        "子宫平滑肌瘤": "子宫肌瘤",
        "透析": "肾透析",
        "血液透析": "肾透析",
        "胆囊切除": "胆囊切除术",
        "肾切除": "肾切除术",
        "脾切除": "脾切除术",
        "睾丸切除": "睾丸切除术",
        "射频消融": "射频消融术",
    })

    # 记录去重移入同义词表的条目
    for drop_row, (keep_row, alias, canonical) in EXACT_DUPLICATE_DROPS.items():
        disease_synonyms[alias] = canonical

    seq = 0
    for idx, row in enumerate(raw_rows, start=3):
        name = str(row[0] or "").strip()
        prod_type = str(row[1] or "").strip()
        rule_type = str(row[2] or "核保规则").strip()
        priority = int(row[3]) if row[3] is not None and str(row[3]).strip() != "" else 10
        raw_cond = str(row[4] or "").strip()
        conclusion = str(row[5] or "").strip()
        extra_rate = normalize_rate(row[6])
        exclusion_parts = str(row[7] or "").strip()
        defer_months = normalize_int(row[8])
        desc = str(row[9] or "").strip()

        # 精确重复行去重
        if idx in EXACT_DUPLICATE_DROPS:
            keep_row, alias, canonical = EXACT_DUPLICATE_DROPS[idx]
            audit_events.append({
                "category": "exact_duplicate_removed",
                "excel_row": idx,
                "field": "整行",
                "before": f"[{prod_type}] {name} | {raw_cond} -> {conclusion}",
                "after": f"合并至第 {keep_row} 行，并将别名 '{alias}' -> '{canonical}' 写入同义词库",
                "reason": "与同险种已有规则的命中条件、优先级、核保结论完全一致，去重以防重复命中",
            })
            continue

        tags: list[str] = []

        # 修复名称与结论矛盾
        if idx in NAME_CONTRADICTION_FIXES:
            new_name, new_desc, reason = NAME_CONTRADICTION_FIXES[idx]
            audit_events.append({
                "category": "name_contradiction",
                "excel_row": idx,
                "field": "规则名称*",
                "before": name,
                "after": new_name,
                "reason": reason,
            })
            name = new_name
            if new_desc is not None:
                desc = new_desc
            tags.append("name_contradiction_fixed")

        # 描述错字微修
        if idx in DESC_TYPO_FIXES:
            new_desc, reason = DESC_TYPO_FIXES[idx]
            audit_events.append({
                "category": "desc_typo",
                "excel_row": idx,
                "field": "核保描述",
                "before": desc,
                "after": new_desc,
                "reason": reason,
            })
            desc = new_desc
            tags.append("desc_typo_fixed")

        # 清洗命中条件
        cleaned_cond, cond_tags = clean_condition_expression(idx, raw_cond, audit_events)
        tags.extend(cond_tags)

        # 解析 DSL AST（100% 强制校验）
        ast = parse_dsl(cleaned_cond)

        # 自动从单病种规则名收获别名 -> 规范病名（排除错译行与不适合泛化的条目）
        if len(ast["clauses"]) == 1 and ast["clauses"][0]["field"] == "疾病":
            canonical_disease = str(ast["clauses"][0]["value"])
            alias_candidate = extract_alias_from_rule_name(name)
            if (
                alias_candidate
                and alias_candidate != canonical_disease
                and alias_candidate not in ("异常心电图", "酒精摄入", "吸烟", "脂肪肝", "乙肝", "皮肤痣")
                and "/" not in alias_candidate
            ):
                disease_synonyms.setdefault(alias_candidate, canonical_disease)

        seq += 1
        cleaned_rules.append({
            "rule_code": f"UW-CC-{seq:03d}",
            "source": "rule_export",
            "source_excel_row": idx,
            "rule_name": name,
            "product_type": prod_type,
            "rule_type": rule_type,
            "priority": priority,
            "condition_expr": cleaned_cond,
            "condition_ast": ast,
            "conclusion": conclusion,
            "extra_rate": extra_rate,
            "exclusion_parts": exclusion_parts,
            "defer_months": defer_months,
            "description": desc,
            "enabled": True,
            "cleaning_tags": tags,
        })

    # 追加作业材料.xlsx 补齐的 3 种缺口疾病规则
    for s_idx, sup in enumerate(SUPPLEMENT_RULES, start=1):
        ast = parse_dsl(sup["condition_expr"])
        cleaned_rules.append({
            "rule_code": f"UW-DT-{s_idx:03d}",
            "source": "disease_tree_supplement",
            "source_excel_row": None,
            **sup,
            "condition_ast": ast,
            "enabled": True,
            "cleaning_tags": ["supplement_from_disease_tree"],
        })
    audit_events.append({
        "category": "disease_gap_supplement",
        "excel_row": None,
        "field": "新增补齐规则",
        "before": "683条清单中缺失：肠息肉、肝内钙化斑、不完全左束支传导阻滞",
        "after": f"补齐 {len(SUPPLEMENT_RULES)} 条规则（UW-DT-001 ~ UW-DT-{len(SUPPLEMENT_RULES):03d}），覆盖寿险/重疾险/健康险",
        "reason": "对齐《作业材料.xlsx》13 种疾病全覆盖要求",
    })

    # 解析 13 种疾病精细追问树
    disease_trees = parse_disease_trees(audit_events)

    # ==========================================================================
    # 6. 硬性质量断言（任一不通过即报错终止）
    # ==========================================================================
    seen_keys: set[tuple[str, str]] = set()
    dirty_tokens = list(ENGLISH_ENUM_VALUE_MAP.keys()) + ["disease_"]
    for r in cleaned_rules:
        # (1) 绝不允许残留 disease_ 或英文 slug
        for tok in dirty_tokens:
            assert tok not in r["condition_expr"], f"残留脏标记 {tok} 于 {r['rule_code']}: {r['condition_expr']}"
        # (2) 绝不允许同险种完全重复条件冲突
        key = (r["product_type"], r["condition_expr"])
        assert key not in seen_keys, f"仍存在重复 (product_type, condition_expr): {key} ({r['rule_code']})"
        seen_keys.add(key)
        # (3) 意外险年龄规则必须不再拦截 0-65 岁
        if r["source_excel_row"] == 25:
            assert r["condition_expr"] == "年龄大于等于66"
        # (4) 3 条矛盾名称必须已消除
        if r["source_excel_row"] in (4, 16):
            assert "拒保" not in r["rule_name"] and "加费" in r["rule_name"]
        if r["source_excel_row"] == 20:
            assert "加费" not in r["rule_name"] and "拒保" in r["rule_name"]

    assert len(disease_trees) == 13, f"期望 13 种精细疾病，实际 {len(disease_trees)}"
    assert sum(1 for d in disease_trees if d["has_decision_tree"]) == 6
    assert sum(1 for d in disease_trees if not d["has_decision_tree"]) == 7

    # ==========================================================================
    # 7. 落盘输出
    # ==========================================================================
    generated_at = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")

    rules_payload = {
        "schema_version": "1.0.0",
        "generated_at": generated_at,
        "stats": {
            "raw_rule_count": len(raw_rows),
            "exact_duplicates_removed": len(EXACT_DUPLICATE_DROPS),
            "base_rules_retained": len(raw_rows) - len(EXACT_DUPLICATE_DROPS),
            "supplement_rules_added": len(SUPPLEMENT_RULES),
            "total_rules": len(cleaned_rules),
            "by_product_type": dict(Counter(r["product_type"] for r in cleaned_rules)),
            "by_rule_type": dict(Counter(r["rule_type"] for r in cleaned_rules)),
            "by_conclusion": dict(Counter(r["conclusion"] for r in cleaned_rules)),
        },
        "rules": cleaned_rules,
    }
    (OUTPUT_DIR / "rules_cleaned.json").write_text(
        json.dumps(rules_payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    export_cleaned_xlsx(cleaned_rules, OUTPUT_DIR / "rules_cleaned.xlsx")

    trees_payload = {
        "schema_version": "1.0.0",
        "generated_at": generated_at,
        "stats": {
            "total_diseases": len(disease_trees),
            "multi_level_tree_count": sum(1 for d in disease_trees if d["has_decision_tree"]),
            "direct_conclusion_count": sum(1 for d in disease_trees if not d["has_decision_tree"]),
            "categories": dict(Counter(d["category"] for d in disease_trees)),
        },
        "diseases": disease_trees,
    }
    (OUTPUT_DIR / "disease_trees.json").write_text(
        json.dumps(trees_payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    synonyms_payload = {
        "schema_version": "1.0.0",
        "generated_at": generated_at,
        "field_schema": FIELD_SCHEMA,
        "enum_synonyms": {
            "乙肝状态": {
                "small_three_positive": "小三阳",
                "乙肝小三阳": "小三阳",
                "big_three_positive": "大三阳",
                "乙肝大三阳": "大三阳",
                "carrier": "病毒携带者",
                "乙肝携带者": "病毒携带者",
            },
            "爱好": {
                "extreme_sport": "极限运动",
                "高危运动": "极限运动",
                "攀岩": "极限运动",
                "跳伞": "极限运动",
                "潜水": "极限运动",
                "赛车": "极限运动",
            },
            "boolean": {
                "true": "是",
                "yes": "是",
                "y": "是",
                "1": "是",
                "有": "是",
                "false": "否",
                "no": "否",
                "n": "否",
                "0": "否",
                "无": "否",
            },
        },
        "disease_synonyms": dict(sorted(disease_synonyms.items())),
    }
    (OUTPUT_DIR / "synonyms.json").write_text(
        json.dumps(synonyms_payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    audit_summary = dict(Counter(e["category"] for e in audit_events))
    audit_payload = {
        "generated_at": generated_at,
        "source_files": [str(RAW_RULES_XLSX.name), str(RAW_DISEASE_XLSX.name)],
        "summary_by_category": audit_summary,
        "total_audit_events": len(audit_events),
        "stats": rules_payload["stats"],
        "events": audit_events,
    }
    (OUTPUT_DIR / "cleaning_audit.json").write_text(
        json.dumps(audit_payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("=== UnderLens 规则与疾病库清洗完成 ===")
    print(json.dumps(rules_payload["stats"], ensure_ascii=False, indent=2))
    print("审计事件统计:", json.dumps(audit_summary, ensure_ascii=False))
    print(f"疾病同义词词典条目数: {len(disease_synonyms)}")
    print(f"疾病追问树数量: {len(disease_trees)} (多级追问 6 + 直出结论 7)")


if __name__ == "__main__":
    main()
