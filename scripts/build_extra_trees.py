"""
生成 data/disease_trees_extra.json：项目组补充的高频病追问树（老师 作业材料.xlsx 的 13 种之外）。

- 每棵树 2–3 层问题，每个答案给出 寿险 / 重疾险 / 健康险 / 防癌险 四个险种的结论；
- 问题里的医学分界值（痛风每年 2 次、血尿酸 540、胆囊息肉 1 厘米、肺结节稳定 2 年、BI-RADS 分级）对照过默沙东诊疗手册或国内指南；
- 各险种结论是项目组的模拟口径，偏保守，没有公开出处，标注为“待核保人员审核”；
- 科普正文、资料清单、缺资料影响直接取自 data/medical_knowledge.json，避免两处各写一份。

用法（项目根目录）：python scripts/build_extra_trees.py
"""

from __future__ import annotations

import datetime as dt
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KB = json.loads((ROOT / "data" / "medical_knowledge.json").read_text(encoding="utf-8"))
KB_BY_NAME = {e["name"]: e for e in KB["entries"]}
OUT = ROOT / "data" / "disease_trees_extra.json"
PRODUCTS = ("寿险", "重疾险", "健康险", "防癌险")


# ---------- 结论构造 ----------
def std():
    return {"conclusion": "标准体承保", "raw_text": "标体承保", "exclusion_note": "", "needs_manual_review": False}


def add(note: str = "加费承保"):
    return {"conclusion": "加费承保", "raw_text": note, "exclusion_note": "", "needs_manual_review": False}


def excl(note: str):
    return {"conclusion": "除外责任", "raw_text": f"除外：{note}", "exclusion_note": note, "needs_manual_review": False}


def defer(note: str = "延期承保"):
    return {"conclusion": "延期承保", "raw_text": note, "exclusion_note": "", "needs_manual_review": False}


def decline(note: str = "无法承保"):
    return {"conclusion": "拒保", "raw_text": note, "exclusion_note": "", "needs_manual_review": False}


def manual(note: str):
    return {"conclusion": "转人工", "raw_text": note, "exclusion_note": "", "needs_manual_review": True}


def results(life, ci, health, cancer):
    return dict(zip(PRODUCTS, (life, ci, health, cancer)))


def node(question: str, level: int, options: list[dict]):
    return {"question": question, "level": level, "options": options}


def leaf(label: str, res: dict):
    return {"label": label, "results": res}


def branch(label: str, nxt: dict):
    return {"label": label, "next": nxt}


# ---------- 8 棵高频病追问树 ----------
TREES: list[tuple[str, str, str, dict]] = [
    (
        "高尿酸血症",
        "Hyperuricemia / Gout",
        "内分泌与代谢",
        node("是否有过痛风发作（关节突然红肿剧痛）？", 1, [
            branch("否，只是体检尿酸偏高", node("最近一次血尿酸是否低于 540 μmol/L？", 2, [
                leaf("是", results(std(), std(), excl("高尿酸血症及痛风相关治疗"), std())),
                leaf("否", results(std(), add(), excl("高尿酸血症及痛风相关治疗"), std())),
            ])),
            branch("是", node("是否有痛风石、尿酸性肾结石或肾功能异常？", 2, [
                branch("否", node("近一年发作是否少于 2 次？", 3, [
                    leaf("是", results(std(), add(), excl("痛风及其并发症"), std())),
                    leaf("否", results(add(), add(), excl("痛风及其并发症"), std())),
                ])),
                leaf("是", results(add(), manual("合并肾脏损害，需提交详细病史资料进行人工核保。"), decline(), std())),
            ])),
        ]),
    ),
    (
        "乳腺结节",
        "Breast Nodule",
        "乳腺",
        node("最近一次乳腺超声的 BI-RADS 分级是？", 1, [
            leaf("1–2 级", results(std(), std(), std(), std())),
            branch("3 级", node("是否已复查满 1 年且没有增大？", 2, [
                leaf("是", results(std(), excl("乳腺恶性肿瘤"), excl("乳腺疾病相关治疗"), excl("乳腺恶性肿瘤"))),
                leaf("否", results(std(), defer("延期至复查稳定后再评估"), excl("乳腺疾病相关治疗"), defer("延期至复查稳定后再评估"))),
            ])),
            branch("4 级及以上", node("是否已穿刺或手术，病理为良性？", 2, [
                leaf("是", results(std(), excl("乳腺恶性肿瘤"), excl("乳腺疾病相关治疗"), excl("乳腺恶性肿瘤"))),
                leaf("否", results(defer("待明确病理后再评估"), defer("待明确病理后再评估"), defer("待明确病理后再评估"), defer("待明确病理后再评估"))),
            ])),
            leaf("不清楚", results(*(manual("请提供含 BI-RADS 分级的乳腺超声报告，由核保人员评估。"),) * 4)),
        ]),
    ),
    (
        "肺结节",
        "Pulmonary Nodule",
        "呼吸系统",
        node("CT 报告中最大结节的直径是？", 1, [
            branch("5 毫米及以下", node("复查 CT 是否已稳定 2 年以上？", 2, [
                leaf("是", results(std(), std(), std(), std())),
                leaf("否", results(std(), defer("延期至复查稳定后再评估"), defer("延期至复查稳定后再评估"), defer("延期至复查稳定后再评估"))),
            ])),
            branch("6–8 毫米", node("复查 CT 是否已稳定 2 年以上？", 2, [
                leaf("是", results(std(), excl("肺恶性肿瘤"), excl("肺结节相关治疗"), excl("肺恶性肿瘤"))),
                leaf("否", results(defer(), defer(), defer(), defer())),
            ])),
            branch("8 毫米以上", node("是否已手术切除，病理为良性？", 2, [
                leaf("是", results(std(), std(), std(), std())),
                leaf("否", results(defer("待明确性质后再评估"), defer("待明确性质后再评估"), defer("待明确性质后再评估"), defer("待明确性质后再评估"))),
            ])),
        ]),
    ),
    (
        "胆囊息肉",
        "Gallbladder Polyp",
        "肝胆",
        node("最大息肉的直径是否小于 1 厘米？", 1, [
            branch("是", node("复查是否稳定（1 年内没有增大）？", 2, [
                leaf("是", results(std(), std(), excl("胆囊疾病相关治疗"), std())),
                leaf("否", results(std(), excl("胆囊恶性肿瘤"), excl("胆囊疾病相关治疗"), excl("胆囊恶性肿瘤"))),
            ])),
            branch("否，1 厘米及以上", node("是否已切除胆囊，病理为良性？", 2, [
                leaf("是", results(std(), std(), std(), std())),
                leaf("否", results(std(), defer("建议手术后再评估"), defer("建议手术后再评估"), defer("建议手术后再评估"))),
            ])),
        ]),
    ),
    (
        "胆结石",
        "Gallstones",
        "肝胆",
        node("是否已切除胆囊？", 1, [
            branch("是", node("术后是否已满 3 个月且恢复良好？", 2, [
                leaf("是", results(std(), std(), std(), std())),
                leaf("否", results(std(), defer("术后满 3 个月再评估"), defer("术后满 3 个月再评估"), std())),
            ])),
            branch("否", node("近一年是否有过胆绞痛、胆囊炎或胰腺炎发作？", 2, [
                leaf("否", results(std(), std(), excl("胆囊、胆管疾病及胰腺炎"), std())),
                leaf("是", results(std(), add(), excl("胆囊、胆管疾病及胰腺炎"), std())),
            ])),
        ]),
    ),
    (
        "肾结石",
        "Kidney Stones",
        "泌尿系统",
        node("是否合并肾积水、反复泌尿系感染或肾功能异常？", 1, [
            branch("否", node("最大结石是否小于 1 厘米（或已排出、已处理）？", 2, [
                leaf("是", results(std(), std(), excl("泌尿系结石及其并发症"), std())),
                leaf("否", results(std(), std(), defer("结石处理后再评估"), std())),
            ])),
            leaf("是", results(*(manual("合并肾积水或肾功能异常，需提交详细病史资料进行人工核保。"),) * 3, std())),
        ]),
    ),
    (
        "甲状腺功能亢进",
        "Hyperthyroidism",
        "内分泌与代谢",
        node("目前甲状腺功能是否已恢复正常，并稳定 6 个月以上？", 1, [
            branch("是", node("现在的治疗情况是？", 2, [
                leaf("仍在服药", results(std(), add(), excl("甲状腺疾病及其并发症"), std())),
                leaf("已停药或做过碘-131、手术", results(std(), std(), excl("甲状腺疾病及其并发症"), std())),
            ])),
            branch("否", node("是否有突眼、心律失常（如房颤）或心力衰竭？", 2, [
                leaf("否", results(add(), defer("甲功稳定后再评估"), defer("甲功稳定后再评估"), std())),
                leaf("是", results(defer(), decline(), decline(), std())),
            ])),
        ]),
    ),
    (
        "哮喘",
        "Asthma",
        "呼吸系统",
        node("近一年是否因哮喘住院或看过急诊？", 1, [
            branch("否", node("是否需要每天长期用药（如吸入激素）来控制？", 2, [
                leaf("否，只是偶尔发作", results(std(), std(), excl("哮喘及其并发症"), std())),
                leaf("是", results(add(), add(), excl("哮喘及其并发症"), std())),
            ])),
            leaf("是", results(defer(), decline(), decline(), std())),
        ]),
    ),
]


def guideline_name(entry: dict) -> str:
    """国内诊疗指南那条（题录链接或只有名称），没有则用第一条"""
    refs = entry.get("references", [])
    for ref in refs:
        if ref.get("link_type") != "article":
            return ref["name"]
    return refs[0]["name"] if refs else ""


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    today = dt.date.today().isoformat()
    diseases = []
    for idx, (name, english, category, tree) in enumerate(TREES, start=1):
        kb = KB_BY_NAME[name]
        diseases.append({
            "disease_id": f"DT-X{idx:02d}",
            "category": category,
            "name": name,
            "english_name": english,
            "raw_name": f"{name}-{english}",
            "definition": kb["summary"],
            "has_decision_tree": True,
            "required_docs": kb["required_docs"],
            "missing_impact": kb["missing_impact"],
            "authority_source": guideline_name(kb),
            "authority_url": "",
            "updated_at": today,
            "direct_results": None,
            "source": "project_curated",
            "review_note": "追问分界值参考公开医学资料；各险种结论为项目组的模拟口径，偏保守，正式使用前需经核保人员审核。",
            "tree": tree,
        })
    OUT.write_text(
        json.dumps({
            "schema_version": "1.0.0",
            "generated_at": today,
            "notice": "项目组补充的高频病追问树（老师 作业材料.xlsx 的 13 种之外），由 scripts/build_extra_trees.py 生成，请勿手改。",
            "diseases": diseases,
        }, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"已生成 {len(diseases)} 棵追问树 -> {OUT.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
