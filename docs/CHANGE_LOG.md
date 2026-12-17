# 核镜（UnderLens）— 变更与数据治理日志

> 本文件记录项目演进过程中的关键数据清洗、架构决策、核心功能变更与验证证据，作为后续需求文档（`REQUIREMENT.md`）与系统设计文档（`DESIGN.md`）的事实依据。

---

## [2026-12-10] 规则库全量脏数据清洗与双源疾病库融合

### 1. 变更背景与目标
在项目进入代码研发前，对两份原始只读课程数据执行脚本化、可复现的清洗与融合，消除逻辑反转、名实矛盾、英文枚举/`disease_` 前缀、上游机翻错译、条件过度截断及同义重复冲突，产出与技术栈无关的标准底盘数据包。

- **输入源（严格只读，未做任何修改）**：
  - `../Vibe Coding智能核保工具课程 -瑞泰人寿/作业参考材料/rule_export_规则清单.xlsx`（683 条原始规则）
  - `../智能科技在预核保环节的应用-瑞泰人寿/作业材料.xlsx`（5 大系统 13 种疾病精细追问树与医学释义）
- **清洗脚本**：[scripts/clean_rules.py](../scripts/clean_rules.py)
- **产出资产**：
  - [data/rules_cleaned.json](../data/rules_cleaned.json)：677 条已清洗并解析为结构化 AST 的全量规则（`UW-CC-001`～`UW-CC-668` + `UW-DT-001`～`UW-DT-009`）
  - [data/rules_cleaned.xlsx](../data/rules_cleaned.xlsx)：与 `rule_template_规则模版.xlsx` 1:1 字段对齐的可直接导入 Excel
  - [data/disease_trees.json](../data/disease_trees.json)：13 种疾病结构化决策树（6 种多级追问 + 7 种直出结论）、医学科普、核保所需资料清单与权威出处元数据
  - [data/synonyms.json](../data/synonyms.json)：106 条疾病同义词映射、枚举归一化字典及 20 个确定性 DSL 字段 Schema
  - [data/cleaning_audit.json](../data/cleaning_audit.json)：机器可读的 88 条逐行清洗差异审计日志

---

### 2. 数据规模变化总览

| 指标 | 数值 | 说明 |
| :--- | :---: | :--- |
| 原始规则条数（`rule_export_规则清单.xlsx`） | **683** | 跳过第 1 行表头与第 2 行填写说明 |
| 精确同义冗余行去重 | **-15** | 条件/险种/优先级/结论完全重复；别名统一沉淀进 `synonyms.json` |
| 保留并清洗的底盘规则 | **668** | 编号 `UW-CC-001` ~ `UW-CC-668` |
| 依据《作业材料.xlsx》补齐缺口疾病规则 | **+9** | 补齐肠息肉、肝内钙化斑、不完全左束支传导阻滞 × 3 险种（`UW-DT-001` ~ `UW-DT-009`） |
| **清洗融合后规则总数** | **677** | 健康险 272 / 重疾险 206 / 寿险 190 / 意外险 9（核保规则 669 + 投保规则 8） |
| 13 种疾病精细决策树 | **13** | 多级交互追问树 6 种 + 直出分险种结论 7 种 |
| 规范化疾病同义词词典 | **106** | 覆盖英文 slug、口语别名、规则名简称与体检报告常见表述 |
| 全量审计留痕事件总数 | **88** | 详见下文分类清单 |

---

### 3. 逐类清洗明细与前后对照

#### 3.1 严重逻辑反转 Bug 修复（1 条）

| 源 Excel 行 | 适用产品 | 规则名称 | 清洗前（命中条件） | 清洗后（命中条件） | 修复依据 |
| :---: | :---: | :--- | :--- | :--- | :--- |
| **R25** | 意外险 | 意外险年龄超限拒保规则 | `年龄大于等于0 且 年龄小于等于65` | `年龄大于等于66` | 原条件导致 0～65 岁正常投保人全被秒拒，与描述“投保年龄大于65周岁，不符合投保要求”完全相反；对齐 R680/R681 写法修正。 |

#### 3.2 规则名称与核保结论自相矛盾修复（3 条）+ 文本微修（1 条）

| 源 Excel 行 | 字段 | 清洗前 | 清洗后 | 修复依据 |
| :---: | :---: | :--- | :--- | :--- |
| **R4** | `规则名称*` | `高血压2级及以上拒保规则` | `高血压2级及以上加费承保规则` | 实际结论为`加费承保(20%)`，描述为“高血压2级加费承保，加费比例20%。” |
| **R16** | `规则名称*` | `重疾险高血压2级及以上拒保规则` | `重疾险高血压2级及以上加费承保规则` | 实际结论为`加费承保(20%)`，描述一致 |
| **R20** | `规则名称*` | `重疾险高危职业加费规则` | `重疾险高危职业拒保规则` | 实际结论为`拒保`，描述为“重疾险高危职业拒保” |
| **R9** | `核保描述` | `BMI在27到32中之间，加费承保，加费比例15%。` | `BMI在27到32之间，加费承保，加费比例15%。` | 修正“中之间”错别字 |

#### 3.3 非标准程序员英文枚举 / Slug 规范化（18 条）

| 源 Excel 行 | 条数 | 清洗前条件片段 | 清洗后标准条件 | 说明 |
| :---: | :---: | :--- | :--- | :--- |
| **R13** | 1 | `乙肝状态等于small_three_positive` | `乙肝状态等于小三阳` | 原英文枚举转入 `synonyms.json` |
| **R21** | 1 | `乙肝状态等于big_three_positive` | `乙肝状态等于大三阳` | 原英文枚举转入 `synonyms.json` |
| **R28** | 1 | `爱好等于extreme_sport` | `爱好等于极限运动` | 原英文枚举转入 `synonyms.json` |
| **R30** | 1 | `疾病患有mental_illness` | `疾病患有精神疾病` | 原英文 slug 转入 `synonyms.json` |
| **R118–119** | 2 | `疾病患有肝纤维化或疾病患有hepatic_fibrosis` | `疾病患有肝纤维化` | 去除冗余英文 `OR` 分支，英文转入同义词库 |
| **R360–362** | 3 | `疾病患有focal_proliferative_glomerulonephritis` | `疾病患有局灶增生性肾小球肾炎` | 对齐同行规则名称中文病名 |
| **R366–368** | 3 | `疾病患有mesenchymal_proliferative_glomerulonephritis` | `疾病患有系膜增生性肾小球肾炎` | 对齐同行规则名称中文病名 |
| **R369–371** | 3 | `疾病患有crescentic_glomerulonephritis` | `疾病患有新月体性肾小球肾炎` | 对齐同行规则名称中文病名 |
| **R372–374** | 3 | `疾病患有focal_segmental_glomerulonephritis` | `疾病患有局灶节段性肾小球肾炎` | 对齐同行规则名称中文病名 |

> **保留项说明（12 条规范医学简称）**：`Barrett食管`（R70–72）、`ST段改变`（R250–252）、`T波改变`（R253–255）、`IgA肾病`（R363–365）属于临床通用医学简称，保留原实体并在 `synonyms.json` 中补充中文别名（如 `巴雷特食管`）。

#### 3.4 `disease_` 编程前缀剥离（10 条）

| 源 Excel 行 | 条数 | 清洗前 | 清洗后 |
| :---: | :---: | :--- | :--- |
| **R306** | 1 | `疾病患有disease_高尿酸血症` | `疾病患有高尿酸血症` |
| **R328** | 1 | `疾病患有disease_局灶性结节性增生` | `疾病患有局灶性结节性增生` |
| **R450** | 1 | `疾病患有disease_抑郁症` | `疾病患有抑郁症` |
| **R560–562** | 3 | `疾病患有disease_臀纹不对称` | `疾病患有臀纹不对称` |
| **R566** | 1 | `疾病患有disease_腹股沟疝` | `疾病患有腹股沟疝` |
| **R673–675** | 3 | `疾病患有disease_除甲癌外的恶性肿瘤` | `疾病患有除甲癌外的恶性肿瘤` |

#### 3.5 深度审计新发现：上游错译、截断过度泛化与冲突消歧（34 条）

| 源 Excel 行 | 条数 | 清洗前条件 | 清洗后条件 | 问题根因 |
| :---: | :---: | :--- | :--- | :--- |
| **R50–52** | 3 | `疾病患有结节` | `疾病患有肺结节` | 上游条件被截断为“结节”，极易误伤甲状腺/乳腺结节导致错误拒保 |
| **R67–69** | 3 | `疾病患有支气管炎` | `疾病患有慢性支气管炎` | 规则名称为慢性支气管炎，与 R47–49 普通支气管炎条件冲突 |
| **R73–75** | 3 | `疾病患有闭锁` | `疾病患有食道闭锁` | 上游条件过度截断为“闭锁” |
| **R79–81** | 3 | `疾病患有静脉曲张` | `疾病患有食道静脉曲张` | 食道静脉曲张（P5 拒保）与 R256 腿部曲张静脉（P15 除外）同名碰撞 |
| **R256** | 1 | `疾病患有静脉曲张` | `疾病患有下肢静脉曲张` | 同上，消歧后下肢静脉曲张正常命中除外责任而非误拒 |
| **R194–196** | 3 | `疾病患有早产` | `疾病患有预激综合征` | 上游机翻事故：`pre-excitation syndrome` 被错译为“早产” |
| **R391–392** | 2 | `疾病患有结石` | `疾病患有膀胱结石` | 规则名称为膀胱结石，原条件过度泛化为“结石” |
| **R540** | 1 | `疾病患有颈椎滑囊炎` | `疾病患有宫颈囊肿` | 上游机翻事故：`Cervical bursa`（宫颈囊肿）被错译为“颈椎滑囊炎” |
| **R570–572** | 3 | `疾病患有手部疾病` | `疾病患有手足口病` | 上游实体映射错误 |
| **R612–614** | 3 | `疾病患有韧带损伤` | `疾病患有肌腱损伤` | 肌腱损伤（P8 延期）被错写为韧带损伤，与 R615–617 韧带损伤（P25 拒保）冲突 |
| **R631–633** | 3 | `疾病患有肉瘤` | `疾病患有脑脊骨肉瘤` | 上游条件过度截断为“肉瘤” |
| **R652–654** | 3 | `疾病患有癌` | `疾病患有乳腺癌` | 上游条件过度截断为“癌” |
| **R669–671** | 3 | `疾病患有痣` | `疾病患有皮肤痣` | 上游条件过度截断为“痣” |

#### 3.6 完全重复规则去重（15 条）与缺口补齐（9 条）

- **精确去重（15 条）**：同一险种下命中条件、优先级与核保结论完全相同的重复行合并保留 1 条，被合并行的中文名转入 `synonyms.json`：
  - R107（合并入 R106 `非酒精性脂肪性肝炎`）、R108–110（`酒精肝` 合并入 R111–113 `酒精性脂肪肝`）、R137–139（`胆道发育不全` 合并入 R134–136 `胆道闭锁`）、R444–446（`阿尔茨海默病` 合并入 R441–443 `老年性痴呆`）、R579–581（`低出生体重儿` 合并入 R576–578 `早产儿`）、R602–603（`外伤性硬膜外血肿` 重疾/医疗合并入 R599–600 `颅脑外伤`，保留 R601 寿险）。
- **缺口补齐（9 条）**：针对《作业材料.xlsx》中存在但 683 条底盘完全缺失的 3 种疾病——**肠息肉、肝内钙化斑、不完全左束支传导阻滞**，新增 `UW-DT-001`～`UW-DT-009`（覆盖寿险、重疾险、健康险），确保后台规则库可检可配，且与前台精细追问树无缝衔接。

#### 3.7 《作业材料.xlsx》13 种疾病追问树清洗（5 条）

- **消除双重否定歧义（4 行，R26–29 肾积水）**：原问题三“无 并发症（腰痛、血尿、蛋白尿和泌尿系统感染等）”搭配答案“无/有”易误导用户，结合核保结论验证后改为“是否有并发症（腰痛、血尿、蛋白尿和泌尿系统感染等）”（`无`=无并发症、`有`=有并发症）。
- **分支跳转结构化**：支气管扩张 R4“按照现症处理”建模为 `redirect_to_answer: "是"` 跳转节点，引导状态机自动转入现症轻/中/重度追问分支。
- **文本瑕疵修正（1 行，R31 尿道炎）**：清理释义末尾多余句号 `。。` → `。`。

---

### 4. 核保引擎设计特别备忘（审计副产品）

1. **R676–678 生活方式条目隔离**：原清单末尾保留了 `R676 酒精摄入（疾病患有饮酒 -> 拒保）` 与 `R677–678 吸烟（疾病患有吸烟 -> 拒保）`。对话状态机须将常规的 `是否吸烟`、`是否饮酒` 存放在生活习惯槽位，**严禁将普通吸烟/偶尔饮酒直接塞入 `疾病` 列表**，避免误触发拒保规则。
2. **缺失数值参数的加费/延期规则**：原表中有 15 条单病种加费规则未填加费比例、153 条单病种延期规则未填延期月数（属于源数据固有特征，非错误）。UI 展示与 PDF 报告导出时，空值统一按模板规范显示 `-` 或提示“具体比例/期限以人工复核为准”。

---

### 5. 验证结果
运行 `python scripts/clean_rules.py` 及独立断言校验，全部通过：
- 677 条规则 100% 通过 20 字段确定性 DSL AST 解析（0 条未解析子句、0 条混合 `且/或` 歧义）；
- 0 条残留 `disease_` 前缀或非标准英文 slug；
- 0 组同险种 `(product_type, condition_expr)` 重复冲突；
- 关键回归用例实测通过：
  - 30 岁健康体买意外险：0 命中（不再被 R25 误拒）；66 岁买意外险：精准命中拒保；
  - 官方 `体检报告.pdf` 剧本 B（健康险 + BMI 29.0 + 轻度脂肪肝）：精准命中 `UW-CC-007 BMI偏高加费承保规则(+15%)` 与 `UW-CC-010 脂肪肝轻度除外责任规则`；
  - 下肢静脉曲张买健康险：精准命中 `UW-CC-247 除外责任`（不再被食道静脉曲张 P5 误拒）；
  - 乙肝小三阳+肝功能正常买健康险：精准命中 `UW-CC-011 加费承保(+15%)`；
  - 预激综合征买寿险：精准命中预激综合征规则；
  - `data/rules_cleaned.xlsx` 与 `data/rules_cleaned.json` 行数及 10 列模板契约 100% 一致。

---

## [2026-12-10] Milestone 1 · 技术栈拍板、Tauri 2 + SQLite 底座与确定性核保引擎

- **架构拍板**：确定采用 **Tauri 2 (2.12.1) + React 19 + TypeScript + Tailwind CSS v4 + Rust (`rusqlite` bundled SQLite + `reqwest` rustls)**；详细分阶段蓝图落盘至 [PLAN.md](./PLAN.md)。
- **Rust 本地底座**：
  - [src-tauri/src/db.rs](../src-tauri/src/db.rs)：建立 6 张核心业务表（`products`、`rules`、`disease_trees`、`sessions`、`messages`、`underwriting_cases`）与 `ai_providers`/`app_settings` 配置表，首次启动幂等灌入 677 条清洗规则、13 种疾病决策树、5 款原型产品与 4 组 OpenAI 兼容网关预设。
  - [src-tauri/src/ai_proxy.rs](../src-tauri/src/ai_proxy.rs)：实现桌面端零 CORS OpenAI-Compatible 请求代理与一键测速 Ping 命令。
- **纯确定性领域层（`src/core/`）**：
  - 完成 `types.ts`、`seedData.ts`、`dsl.ts`（支持 Slide 33 的 AND + OR 双组复合求值）、`normalizer.ts`、`engine.ts`（13 病决策树优先 + 677 规则兜底 + 未收录异常转人工建议）、`stateMachine.ts`（5–10 轮混合收敛）、`excelCodec.ts`（10 列模板无损编解码）、`reportContract.ts`（17+4 契约与手机号脱敏）。
- **验证证据**：`cargo check` 0 error / 0 warning；`tsc --noEmit` 0 error；`vitest run` 10/10 全通过（含 4 条黄金验收剧本与脏数据回归保护）。

---

## [2026-12-10] Milestone 2 · 类 CC-Switch 多模型配置中心与客户端完整闭环

- **类 CC-Switch 多网关管理**（[src/components/ProviderSwitchDrawer.tsx](../src/components/ProviderSwitchDrawer.tsx)、[src/services/aiClient.ts](../src/services/aiClient.ts)）：支持自由新增/编辑/删除任意第三方 OpenAI 兼容端点（自定义 Base URL / API Key / 对话模型 / 视觉多模态模型 / 温度 / 超时 / 自定义请求头），对话与视觉按角色独立激活，支持一键 Ping 测速与离线演示兜底开关（密钥仅存本机 SQLite）。
- **客户端全链路闭环**：
  - [src/services/pdfExamParser.ts](../src/services/pdfExamParser.ts)：基于 `pdfjs-dist` 实现体检 PDF 全页文本层抽取 + 前 4 页高清图像渲染，兼顾纯文本 LLM 与多模态 VLM。
  - [src/components/ClientWorkspace.tsx](../src/components/ClientWorkspace.tsx)、[FactsConfirmationCard.tsx](../src/components/FactsConfirmationCard.tsx)、[DecisionResultPanel.tsx](../src/components/DecisionResultPanel.tsx)、[ConsultationExportModal.tsx](../src/components/ConsultationExportModal.tsx)：跑通险种选品 → 混合对话（官方开场白 + `AI 生成·仅供参考` 微标 + 追问树选项胶囊 + 体检单上传）→ 必经确认卡片（BMI/高血压分级自动联动）→ 预核保结论溯源 + 权威出处医学科普 + 资料清单与缺失影响 + 可选附加销售电子名片的咨询单导出。
- **桌面联调问题修复**：修复 Windows 下 Vite 监听 `src-tauri/target/debug/deps/underlens_lib.dll` 触发 `EBUSY` 文件锁崩溃问题，在 [vite.config.ts](../vite.config.ts) 补齐 `server.watch.ignored: ['**/src-tauri/**']`。

---

## [2026-12-10] Milestone 3 · 核保后台完整工作台与 1:1 标准 17+4 PDF 报告导出

- **UI 解耦纯逻辑层**：
  - [src/core/jsonRuleCodec.ts](../src/core/jsonRuleCodec.ts)：实现结构化 JSON 规则包导出与导入校验（支持增量合并与整库覆盖热替换，拦截非法 DSL 并精准报错）。
  - [src/core/adminHelpers.ts](../src/core/adminHelpers.ts)：抽离后台统计聚合、多维规则/案件筛选与递增规则编号生成器（`UW-CC-xxx`），为后续独立 UI 视觉重构保持视图与业务彻底解耦。
- **核保后台 4 栏工作台（`src/components/admin/`）**：
  - [AdminOverview.tsx](../src/components/admin/AdminOverview.tsx)：实时规则/产品/台账指标、产品与结论分布及待复核案件队列。
  - [RuleLibraryView.tsx](../src/components/admin/RuleLibraryView.tsx) + [RuleEditorModal.tsx](../src/components/admin/RuleEditorModal.tsx)：多维筛选、启停分页、Excel 10 列模板 & JSON 一键导入导出热替换、重置 677 条清洗基线；复刻 Slide 33 左右双栏无代码编辑器（AND 条件组 + OR 条件组 + 20 字段下拉 + 实时自然语言预览与**交互式条件自测沙箱**）。
  - [ProductManagerView.tsx](../src/components/admin/ProductManagerView.tsx)：产品目录增删改与上下架管理（支持拓展防癌险映射）。
  - [CaseReviewView.tsx](../src/components/admin/CaseReviewView.tsx)：全量留痕台账检索、关联会话多轮对话审计回放、核保员人工确认/改判/登记工单号与批注（落实金融 AI 必须保留人工审核环节的合规要求）。
  - [UnderwritingReportModal.tsx](../src/components/admin/UnderwritingReportModal.tsx) + [src/index.css](../src/index.css) 打印隔离样式：1:1 复刻 `核保结论报告模版.pdf` 全部 17 主表字段（空值 `-` 占位、手机号脱敏、固定免责声明）与 4 列规则详情子表，支持 A4 矢量打印另存 PDF 及独立 HTML 归档。
- **验证证据**：
  - `npm run typecheck`（`tsc --noEmit`）：0 error；
  - `npm test`（`core.test.ts` 10 项 + `admin.test.ts` 4 项）：**14 / 14 全通过**；
  - `npm run build`（Vite 生产构建）与 `cargo check`（Rust 后端）：全部 0 error 通过。

---

## [2026-12-10] 修复体检报告误判（他人报告被套用官方样本数据）

- **问题**：未配置 Key 或远端调用失败、且离线兜底开启时，文件名含“体检报告”、出现“爱康国宾”或任一典型异常项，就会被当成官方样本，直接填入“李某某”的身高、血压与脂肪肝等数据。
- **连带问题**：其余报告的本地兜底使用聊天抽取器读取全文。以官方报告实测，会从科普段落与单位中误抽出“糖尿病、饮酒、1 类职业、结节 133mm”。
- **修复**：
  - 新增 [src/core/examReport.ts](../src/core/examReport.ts)：官方样本须机构、5 项测量值与 3 项异常结论全部吻合，与文件名无关；本地兜底只读取性别、身高、体重、BMI、血压等带标签的客观数值，并兼容 PDF 文本层的康熙部首字符。
  - [src/services/aiClient.ts](../src/services/aiClient.ts)：未配 Key、远端失败、模型返回非 JSON 三条回退路径统一改用上述逻辑。
  - [src/components/ClientWorkspace.tsx](../src/components/ClientWorkspace.tsx)：识别不完整时在对话中明确提示；「载入官方体检样本」按钮改为直接使用预置真值，不再请求远端模型。
- **验证证据**：新增 9 项回归测试，`npm test` 23 / 23 通过，`npm run typecheck` 与 `npm run build` 0 error；浏览器实测他人报告、改名后的官方 PDF 与样本按钮三条路径均正确，剧本 B 结论不变（加费 15%、除外脂肪肝、建议转人工）。

---

## [2026-12-10] 修复对话中血压单位被误读为结节直径

- **问题**：对话抽取把 `mmHg` 的前两个字母当成毫米。输入“血压120/80mmHg，甲状腺结节3级，最大径6mm”时，结节最大径被记为 80mm，导致 `UW-CC-003`（TI-RADS 3 级且最大径 ≤10mm，除外责任）无法命中。
- **修复**：[src/core/stateMachine.ts](../src/core/stateMachine.ts) 抽取结节直径时排除 `mmHg`、`mm Hg` 与“毫米汞柱”。
- **验证证据**：新增 1 项回归测试（修复前失败、修复后通过），覆盖三种血压单位写法、厘米换算与规则命中；`npm test` 24 / 24 通过，`npm run typecheck` 与 `npm run build` 0 error。

---

## [2026-12-10] 修复高血压分级与结节 TI-RADS 分级串位

- **问题**：对话抽取只取句中第一个“N级”，且只要提到结节就一律记为 TI-RADS 分级。输入“高血压2级，甲状腺结节TI-RADS 4级”时，结节被记为 2 级、高血压分级丢失，导致 `UW-CC-004`（TI-RADS ≥4 级，拒保）无法命中。
- **修复**：[src/core/stateMachine.ts](../src/core/stateMachine.ts) 逐个判断每处“N级”的归属：先看紧邻的病名（“高血压2级”或“2级高血压”），再看前后文最近的病名，最后才参考会话中已登记的疾病。
- **验证证据**：新增 1 项回归测试（修复前失败、修复后通过），覆盖两病并提的不同顺序与写法、单病、追问中只答分级，以及 TI-RADS 4 级拒保规则命中；`npm test` 25 / 25 通过，`npm run typecheck` 与 `npm run build` 0 error。

---

## [2026-12-10] 修复验收预演中发现的 5 处问题

- **Excel 增量导入使规则重复、加费翻倍**：10 列模板不含规则编号，导入时一律按新编号写入。全量导出后原样导回，规则由 677 变为 1354 条，剧本 B 加费由 15% 变为 30%；先后导入两份文件时，后者还会覆盖前者的新规则。现由 [src/core/excelCodec.ts](../src/core/excelCodec.ts) 的 `reconcileImportedRules` 依次按「险种+条件+结论」「险种+条件」「险种+名称」匹配现有规则，沿用原编号与启停状态，新规则编号接续递增；整库覆盖模式同样保留原编号。官方模板自带的 3 条样例与 `UW-CC-666`～`668` 相同，导入后为更新 3 条，总数仍为 677。
- **咨询单打印残缺**：原打印会带上灰色遮罩，且资料清单后半部分、免责声明与销售名片被截断。现可完整分页打印。
- **核保报告多出空白页**：台账有 41 条案件时，单页报告后多出 2 张空白页。现与咨询单共用同一套打印样式，仅排报告本身。
- **保存复核后无成功提示**：提示会被随后的案件数据刷新立即清除。现仅在切换案件时清除。
- **性别识别遗漏**：“35岁男”这类年龄后直接写性别的说法（即输入框示例的写法）无法识别。现已支持。
- **验证证据**：新增 6 项回归测试，`npm test` 31 / 31 通过，`npm run typecheck` 与 `npm run build` 0 error；在 Edge 内核中对生产构建产物走完验收路线，含上传官方 PDF、Excel 两种导入模式、人工复核及两类 PDF 输出。桌面端随后由用户实机验收通过。

---

## [2026-12-10] 人工改判可一并修改加费、除外与延期条款

- **背景**：原复核表单只能改结论，改判“延期承保”后报告的延期月数仍为“-”，系统原判的加费 15% 与除外部位却保留，报告前后矛盾。
- **改动**：
  - 新增 [src/core/policyTerms.ts](../src/core/policyTerms.ts)：按结论决定可填条款（加费承保须填比例、可选除外；除外责任须填部位、可选加费；延期承保须填月数），不适用的条款保存时清为“-”。规则引擎的条款汇总也改用此处实现，自动结论的输出不变。
  - 复核表单按所选结论显示对应输入框，缺填或数值不合规时拦截并说明原因；保存失败时也会提示。
  - 只有“人工调整”可以偏离系统结论；改选“已确认”或“退回待复核”时，结论与条款恢复为系统原判。
  - 系统原判不会丢失：由案件留存的命中规则还原，显示在复核详情与报告的“人工复核签注”中；17 个主表字段与规则详情子表的格式不变。
  - [src-tauri/src/db.rs](../src-tauri/src/db.rs)：`update_case_review` 同时保存三项条款，表结构无变化；案件不存在时返回错误。
- **验证证据**：新增 5 项前端测试与 1 项 Rust 数据库测试，`npm test` 36 / 36、`cargo test --lib` 1 / 1 通过，`npm run typecheck` 与 `npm run build` 0 error；在 Edge 内核中对生产构建产物走完改判延期、加费、标准体及恢复系统原判的流程；桌面端随后由用户实机验收通过。

---

## [2026-12-10] 自动判拒保或延期时不再带出不适用的条款

- **背景**：同时命中加费与拒保规则时，自动结论为拒保，报告却仍显示加费比例。例如 BMI 29 且甲状腺结节 TI-RADS 4 级投保健康险，原输出为“拒保，加费比例: 15%”。
- **改动**（用户拍板）：[src/core/policyTerms.ts](../src/core/policyTerms.ts) 汇总条款时，拒保不附带加费、除外与延期，延期承保只附带延期月数；其他结论不变，其中转人工因尚未定论，仍保留全部条款供核保员参考。命中规则明细不受影响，未计入的规则仍可追溯。
- **历史案件**：已留痕的案件保留当时的条款文本，不做改写；核保员重新保存复核后按新规则更新。
- **验证证据**：新增 2 项回归测试（修改前失败、修改后通过），`npm test` 38 / 38 通过，`npm run typecheck` 与 `npm run build` 0 error；在 Edge 内核中核对了结论页、咨询单、台账与报告，剧本 B 结论不变。

---

## [2026-12-10] Milestone 3.5 · 全站视觉重构

- **背景**：用户对原界面打 1/10 分，认为通体蓝色、卡片平铺，没有打开的欲望；要求不受科技类产品套路限制，大胆重做。
- **方案**：以体检时的「色盲检查图」为意象重建双端界面，设计语言与约束见 [PLAN.md](./PLAN.md) 第 3 节 Milestone 3.5。
- **主要改动**：
  - 新增点阵引擎 [src/components/plate/plateEngine.ts](../src/components/plate/plateEngine.ts)：在圆内随机密排圆点，遇字形边界自动收小；切换画面时就近挪动旧点，指针经过时有透镜效果；系统开启“减弱动效”时直接显示结果。
  - 客户端改为选品、问询、结论三幕，共用同一张图：选品时图中藏字，问询时按已采集要素从圆心向外上色，出结论时重组为结论用字并切换整屏底色。确认卡由表单改为横线填写，内容齐备时自动让出更多空间；结论首屏新增“依据”一行，直达命中规则。
  - 核保后台每个栏目一种底色。概览以 677 颗圆点呈现规则库，可悬停查看、点击进入规则；从图例可带着筛选条件进入规则库。规则编辑、产品编辑、案件复核、模型接入统一为右侧抽屉；咨询单与核保报告统一为整屏预览。浮层均支持 `Esc` 关闭。
  - 咨询单抬头加入结论点阵图，下载的图文版同样包含；不勾选结论时改用产品用字，避免泄露结论。
  - 打包思源黑体与思源宋体子集，新增裁剪脚本 [scripts/build_fonts.py](../scripts/build_fonts.py)。
- **顺带修复**：
  - 模型配置的「新增」点击无效（原有问题）：新配置会立刻被改选回已保存的配置。
  - 中文输入法组词时按回车会误发消息。
  - 对话消息中的 `**` 未渲染为加粗。
- **未改动**：`src/core/`、`src/services/`、`src-tauri/` 零改动；`src/App.tsx` 只改界面部分；17+4 报告的字段、版式与字体不变。
- **验证证据**：`npm test` 38 / 38、`cargo test --lib` 1 / 1 通过，`npm run typecheck`、`npm run build`、`cargo check` 0 error；在 Chromium 内核中对开发版与生产构建各走完 57 项端到端走查，覆盖官方体检 PDF 真实上传、官方 Excel 模板导入、改规则后前台即时生效、人工改判与两类导出；在 1024×700、1380×880、1920×1010、2560×1370 四种窗口核对版式；咨询单打印 2 页、核保报告 1 页；所有底色上的文字对比度不低于 4.5:1。

---

## [2026-12-10] 修复离线模式漏识别大部分疾病，误判为标准体承保

- **问题**：未配置模型 Key 或调用失败时，对话只认 13 种追问树疾病、同义词和十几种常见病，规则库里的大部分疾病被当作“无疾病”。例如寿险客户说“气胸”得到标准体承保，而 `UW-CC-036` 的结论是延期承保。原因是对话入口没有把规则库病名传给本地抽取器。
- **修复**：
  - [src/services/aiClient.ts](../src/services/aiClient.ts)：`extractSlotsWithProvider` 新增必填参数 `rules`，从当前规则中汇总病名，后台新建、Excel 与 JSON 导入的规则即时生效；设为必填是为了漏传时类型检查直接报错。
  - 新增 [src/core/diseaseMentions.ts](../src/core/diseaseMentions.ts)：疾病识别从状态机中拆出。原逻辑会把长病名拆出短病名，直接传入清单会引入新的误判，因此一并改写。
- **误命中防护**：
  - **病名嵌套**：长病名占位后不再拆分。否则“不完全左束支传导阻滞”（标准体）会连带命中“束支传导阻滞”变成拒保，“新生儿黄疸”（延期）会连带命中“黄疸”变成拒保。“非酒精性脂肪肝”也不再被当作“酒精性脂肪肝”。
  - **否定说法**：支持并列（“没有高血压、糖尿病、气胸”）、后置（“气胸没有”“高血压：无”）及“从没得过”“未见”等说法；原逻辑只认紧邻病名的少数几种，并列时只否定第一个。
  - **跨词误拼**：“喘气胸闷”“远视力”“物流产品”“空腹水平”“神经症状”“乙肝疫苗”等不再识别为疾病。
  - **吸烟饮酒**：无论规则表如何填写，都只进入生活习惯槽位，不进入疾病列表。
- **取舍**：漏记会误判为标准体，误记则会显示在确认卡上、可由客户删除，因此含义不明时一律记录。例如“没有高血压，气胸”“不知道有没有气胸”都会记录气胸。
- **行为变化**：“怀孕”“妊娠”原先被忽略，现记为疾病“妊娠”，健康险按 `UW-CC-498` 延期承保，其他险种转人工。
- **验证证据**：新增 11 项回归测试（修复前全部失败、修复后通过），覆盖规则库全部 268 种疾病（不含吸烟、饮酒）的肯定与否定说法，以及 4 个险种下“对话说出”与“直接登记”结论一致；`npm test` 49 / 49 通过，`npm run typecheck` 与 `npm run build` 0 error；在浏览器中对生产构建产物核对了气胸案例（延期承保）与剧本 B（除外责任、加费 15%、建议转人工，结论不变）。桌面端尚未实机查看。

---

## [2026-12-10] 离线模式识别规则库以外的病名，认不出时转人工

- **问题**：上一项修复后，规则库没有的叫法仍被当作“无疾病”。健康险客户说“肺癌”“恶性肿瘤”“丙型肝炎”“中风”“心梗”，得到的都是标准体承保；某种疾病的规则全部停用或整库替换后，其病名也会失效。
- **处理方式**（用户拍板先补再合并），分三层：
  - **同义说法归入标准病名**：同义词由 106 条增至 158 条，例如丙型肝炎归入丙肝、心梗归入急性心肌梗死、高脂血症归入高血脂。[data/synonyms.json](../data/synonyms.json) 与生成它的 [scripts/clean_rules.py](../scripts/clean_rules.py) 已同步修改；规则数据未改动。
  - **具体癌症归入大类**：肺癌、胃癌等 29 种部位癌，以及淋巴瘤、骨髓瘤、骨肉瘤，按规则库的“除甲癌外的恶性肿瘤”拒保。这是归类而非同义，因此只放在对话识别的词表里；后台单独配置了“肺癌”规则时，以具体病名为准。原位癌与癌前病变不在此列，转人工。
  - **其余病名按原话登记并转人工**：按“溃疡、炎、病、综合征、骨折”等词尾识别，例如胃溃疡、腰椎间盘突出、房颤，各险种均转人工，并在结论中列为“规则库未收录的临床异常”。
- **规则变动后不再失效**：初始规则库与已停用规则中的病名始终可识别；没有生效规则时转人工，不会变成标准体。
- **家族史**：“癌症家族史”“家族有糖尿病史”登记为“X家族史”并转人工，不算作本人患病。
- **误记防护**：“很少生病”“什么病不能保”“重大疾病保险”“肿瘤科医生”“宫颈癌筛查”等说法不登记；已登记甲状腺结节后再说“结节最大径6mm”，不会另记一项。
- **代码**：识别逻辑在 [src/core/diseaseMentions.ts](../src/core/diseaseMentions.ts)，词表拆到 [src/core/diseaseVocabulary.ts](../src/core/diseaseVocabulary.ts)。
- **验证证据**：新增 9 项回归测试，其中 7 项在修复前失败，另 2 项用于防止误记；`npm test` 58 / 58 通过，`npm run typecheck` 与 `npm run build` 0 error。另用近 200 个规则库内外的病名逐一试说，只剩近视、失眠、痛经等 8 种未识别。在浏览器中核对了胃溃疡（转人工）、肺癌（拒保）与剧本 B（结论不变）。桌面端尚未实机查看。

---

## [2026-12-10] 修正转人工案件被写成标准体的文案

- **问题**：规则库没有收录的病名会转人工且不命中任何规则，但结论页仍写“满足该产品的标准体承保条件”，核保报告的规则详情也印“标准体承保（未命中限制规则）”，与结论矛盾。这些文案原来就有，离线识别修复后更容易出现。
- **修复**：[src/components/DecisionResultPanel.tsx](../src/components/DecisionResultPanel.tsx) 在建议转人工时改为说明没有能直接套用的规则、需核保员判断；[src/components/admin/UnderwritingReportModal.tsx](../src/components/admin/UnderwritingReportModal.tsx) 的预览与 HTML 归档改印“转人工（规则库未收录）”并列出具体异常。报告的字段与版式不变，引擎结论不变。
- **验证证据**：离线识别修复并入 `feat/ui-redesign` 后，`npm test` 58 / 58、`cargo test --lib` 1 / 1 通过，`npm run typecheck`、`npm run build`、`cargo check` 0 error；对合并后的生产构建重跑 57 项端到端走查全部通过，并核对了气胸（延期承保）、肺癌（拒保）、胃溃疡（转人工）与无疾病（标准体承保）。桌面端窗口尚未实机查看。

---

## [2026-12-12] Milestone 3.5 · 全量界面走查与细节打磨

- **背景**：对 M3.5 视觉重构做全页面、全弹窗、多分辨率（1024×700 / 1380×880 / 1920×1080 / 2560×1370）实机截图走查，集中修复弹窗遗漏、视觉居中偏移、对比度撞色与窄屏排版错乱问题。
- **弹窗与浮层覆盖**：
  - 新增统一确认纸卡组件 [src/components/ui/ConfirmDialog.tsx](../src/components/ui/ConfirmDialog.tsx)，替换规则删除、规则库恢复 677 条基线、产品删除、核保案件删除共 4 处浏览器原生 `window.confirm` 白弹窗，并为模型配置删除补齐二次确认；支持 `Esc` 仅关闭最上层浮层。
  - 优化抽屉与浮层质感（[src/index.css](../src/index.css)、[src/components/ui/Drawer.tsx](../src/components/ui/Drawer.tsx)）：调润纸张底色并补齐细边与头部/底部分隔线；限制抽屉最大宽度留出左侧半透遮罩，解决 1024px 窗口打开宽抽屉时整屏铺白问题；将案件复核的「保存复核结果」固定到抽屉底栏，消除滚动时按钮被头部截断的穿帮。
  - 结论页（[src/components/DecisionResultPanel.tsx](../src/components/DecisionResultPanel.tsx)）增加滚入详情区时的顶栏纸色过渡遮罩（`.verdict-top-veil`），滚下正文时不再在顶栏背后露出切碎的半截点阵圆盘。
- **光学居中、对齐与对比度修复**：
  - [src/components/plate/palettes.ts](../src/components/plate/palettes.ts) 与 [src/components/admin/ProductManagerView.tsx](../src/components/admin/ProductManagerView.tsx)：为每套色板补充高对比度 `sealInk`，修复「出行意外保综合计划」产品圆形徽记黄字撞粉灰底不可读的问题，并校准 `.seal` 单字居中。
  - [src/index.css](../src/index.css)：修正胶囊按钮（`.btn`）、开始预核保大圆钮（`.stage-start`）、启停开关圆珠（`.switch`）、对话大字圆点（`.msg > .dot`）及确认卡横线行（`.ln`）的垂直居中与对齐；校准后台顶栏与左侧色条 `.rail` 的分界位置，缩短存储提示避免孤字折行。
  - 选品页右下角谜语按钮（`.picker-riddle`）增加随底色联动的柔和底衬，展开后不再与点阵图圆点糊成一片。
- **最小窗口（1024×700）与易漏细节修复**：
  - 17+4 核保报告预览（[src/components/admin/UnderwritingReportModal.tsx](../src/components/admin/UnderwritingReportModal.tsx)）与 `PaperDesk` 调整窄屏栏宽，1024px 下全部 17 个主表标签保持单行不折行，且打印样式与 17+4 模板零改动。
  - 咨询单预览（[src/components/ConsultationExportModal.tsx](../src/components/ConsultationExportModal.tsx)）：1024px 下抬头「参考咨询单」不再孤字折行，展开名片编辑时三个导出主按钮固定在左侧栏底部始终可见；同步外部 `salesCard` 变更。
  - 规则库（[src/components/admin/RuleLibraryView.tsx](../src/components/admin/RuleLibraryView.tsx)）：移除 980px 强制最小宽度并在窄屏收起独立「优先级」列至编号副行，1024px 下完整展示全部核心列与操作按钮；修复导入导出浮层换行与宽屏优先级列居中。
  - 问询对话区（[src/components/client/ConsultThread.tsx](../src/components/client/ConsultThread.tsx)）通过 `ResizeObserver` 在缩窗时保持贴底滚动，消除最新消息被输入栏黑线腰斩问题；概览页修复标题劈词折行；结论页修复转人工理由重复措辞与窄屏按钮换行；台账与规则空态行禁用 hover 灰块并统一居中。
  - 产品编辑补齐「最低投保年龄」字段与行内校验；修复温度/年龄/优先级表单对 `0` 的误判；[index.html](../index.html) 补充内联色盲检查图 SVG 图标，消除浏览器控制台 `favicon.ico` 404 报错。
- **未改动边界**：`src/core/`、`src/services/`、`src-tauri/` 零改动；17+4 官方核保结论报告版式、字段与打印隔离规则保持不变。
- **验证证据**：生产构建下用 Chrome 完成两轮覆盖选品/问询/结论/咨询单/模型接入/后台四栏/全部抽屉与确认弹窗的多分辨率截图复测，控制台 0 error、0 pageerror、0 原生弹窗；`npm run typecheck`、`npm test`（58/58）、`npm run build`、`cargo check`、`cargo test --lib`（1/1）全部通过。桌面端窗口待用户回来实机验收。

---

## [2026-12-13] Milestone 3.5 · 自定义纸面下拉、后台顶栏对齐与确认卡方位文案修正

- **背景**：用户实机桌面验收 M3.5 时指出三处体验瑕疵：① 确认卡暖色底上的原生 `<select>` 弹出刺眼白框，后台规则编辑与台账筛选的原生下拉贴紧左边框且缺乏呼吸感；② 核保后台左上角顶栏被左侧色条 `.rail` 劈成两半，主次层级打架；③ 同意同步修正问询收口提示语中确认卡方位（由“下方”改为“右侧”）。（注：另核实打印预览左侧蓝色控件为 Edge WebView2 原生打印对话框 UI，不属应用样式遗漏。）
- **自定义纸面下拉组件（全站替换 17 处原生 `<select>`）**：
  - 新增 [src/components/ui/SelectMenu.tsx](../src/components/ui/SelectMenu.tsx) 及配套纸面样式（[src/index.css](../src/index.css)），挂 `createPortal` 到 `body`（`z-index: 65`），遵循「圆的可按、方的是纸」语言：象牙纸底、墨色厚边贴合触发横线、空心/实心小圆点标识选中态、充裕左右留白、防裁切自动上下翻转；完整支持键盘方向键/Home/End/Enter/Space 与 `Escape` 捕获隔离（在 `Drawer` 内按 `Esc` 仅收起下拉，不关闭抽屉）。
  - 全站 5 个文件 17 处原生 `<select>` 全部替换：[FactsConfirmationCard.tsx](../src/components/FactsConfirmationCard.tsx)（确认卡横线内与整条 `.ln` 等宽对齐）、[RuleEditorModal.tsx](../src/components/admin/RuleEditorModal.tsx)（20 个条件字段拆分为左主名 + 右分类 `hint` 分列）、[RuleLibraryView.tsx](../src/components/admin/RuleLibraryView.tsx)、[CaseReviewView.tsx](../src/components/admin/CaseReviewView.tsx)、[ProductManagerView.tsx](../src/components/admin/ProductManagerView.tsx)。全站现已 0 处原生 `<select>`。
- **后台左上角导航重排（方案 A）**：
  - 调整 [src/App.tsx](../src/App.tsx) 与 [src/index.css](../src/index.css) 顶栏 `.topbar` 布局：核保后台视图下左色条仅容纳品牌「核镜」与下方四栏菜单；「预核保 / 核保工作台」平滑右移并与 `.desk` 主区标题精确左对齐，「接入模型」靠右并与页面主操作按钮精确右对齐；微调 `.rail-nav` 顶部起位以稳住左右重心；客户端视图保持原有紧凑顶栏，不压挡右侧点阵圆盘。
- **问询收口方位文案修正**：
  - 经用户确认放行，将 [src/core/stateMachine.ts](../src/core/stateMachine.ts) 两处收口提示语的“下方「核保要素确认卡片」”更新为“右侧「核保要素确认卡片」”；保留追问选项胶囊的“下方选项”表述。
- **验证证据**：生产构建下在 Chrome 实测 1380×880 与 1024×700 双分辨率截图与交互断言——后台顶栏左/右对齐误差均为 0.0px，确认卡下拉对齐横线且点击标签正常开关，抽屉内按 `Esc` 仅收起菜单不关抽屉，键盘选值与“右侧”提示语均通过校验，控制台 0 error / 0 pageerror；`npm run typecheck`、`npm test`（58/58）、`npm run build`、`cargo check`、`cargo test --lib`（1/1）全部通过；桌面端窗口已由用户实机验收并合入 `main` 推送远端。

---

## [2026-12-14] 优化核保后台左侧导航栏留白与视觉重心

- **背景**：桌面实机使用发现大屏下后台左色条 `.rail` 复用全页 `--gutter`（88–120px），导致四个导航项整体偏右、左边留白过宽而最长项「核保结论管理」紧贴右侧分界线。
- **改动**：在 [src/index.css](../src/index.css) 新增 `--rail-pad: calc(28 * var(--u))` 并将 `--rail` 调整为 `calc(208 * var(--u))`，统一锚定品牌「核镜」、四栏导航与底部存储提示的左基线；同步调整 `.topbar[data-view="admin"]` 的 `padding-left`、`padding-left` 过渡与 `.topbar-brand` 宽度公式，保持顶栏双端切换与主区标题、模型入口与主区右缘 0.0px 对齐。
- **验证证据**：`npm run typecheck`、`npm test`（58/58）、`npm run build`、`cargo check`、`cargo test --lib`（1/1）全部通过；Chrome 实测 1024×700 / 1380×880 / 1920×1080 三分辨率截图与坐标测量，三处对齐误差 ≤ 0.02px，最长项距分界线 48.8–53.1px，1024px 规则库 0 溢出；桌面端实机确认后合入 `main` 并推送远端。

---

## [2026-12-14] Milestone 4 · 模型接入中心升级、远端安全防线与真 Key 实机联调

- **模型接入与代理升级**：
  - [src-tauri/src/ai_proxy.rs](../src-tauri/src/ai_proxy.rs)、[src-tauri/src/lib.rs](../src-tauri/src/lib.rs) 与 [src/services/aiClient.ts](../src/services/aiClient.ts)：新增 `ai_list_models`（`GET {baseUrl}/models`，兼容 `data` / `models` / 数组返回并去重排序）；自动剥离重复粘贴的 `Bearer ` 前缀与首尾引号；修复 `ai_ping_provider` 不再硬编码 `temperature: 0` 与 `max_tokens: 4`，兼容推理/思考模型；体检报告解析改为读取 `profile.temperature`（不再写死 `0.1`），浏览器模式补齐请求超时中止。
  - [src-tauri/src/db.rs](../src-tauri/src/db.rs) 与 [src/services/repository.ts](../src/services/repository.ts)：新增无损老库自动迁移 `migrate_ai_providers_schema`，允许 `temperature` 为 `NULL`（留空不传）并新增 `reasoning_effort` 列（默认空不传，支持标准 `none/minimal/low/medium/high`）。
  - 新增纸面可搜索模型选择框 [src/components/ui/ModelComboBox.tsx](../src/components/ui/ModelComboBox.tsx) 并升级 [src/components/ProviderSwitchDrawer.tsx](../src/components/ProviderSwitchDrawer.tsx)：支持一键拉取可用模型并搜索点选（看图模型列右对齐向左舒展、常见多模态模型排前、单一重复 `owned_by` 自动隐藏），保留手动输入兜底，抽屉内 `Esc` 捕获隔离不误关抽屉。
- **远端安全防线、思考模型与离线口径收口**：
  - [src/core/diseaseMentions.ts](../src/core/diseaseMentions.ts) 与 [src/services/aiClient.ts](../src/services/aiClient.ts)：远端对话与体检报告合并结果时严格过滤「吸烟/饮酒」生活习惯词（不误伤酒精性脂肪肝），并对同义词与癌症归类做去重；解析 JSON 前剥离 `<think>...</think>` 思考块。
  - [src/core/diseaseVocabulary.ts](../src/core/diseaseVocabulary.ts)：经用户拍板，维持具体癌症归入「除甲癌外的恶性肿瘤」拒保，将「右束支传导阻滞 / 不完全性右束支传导阻滞 / 完全性右束支传导阻滞」拆出走转人工，不再连坐「束支传导阻滞」拒保。
- **真 API Key 实机联调修复（Command Code `deepseek/deepseek-v4.1-flash`，关闭离线兜底）**：
  - 针对真实上传官方 `体检报告.pdf` 暴露的「轻至中度脂肪肝」漏命中 `UW-CC-010` 及「肥胖」误报未收录异常，校准 [src/services/aiClient.ts](../src/services/aiClient.ts) 体检报告 Prompt 与归一化前程度推断，补齐 [src/core/normalizer.ts](../src/core/normalizer.ts) 对 `diseaseSeverity` 的“轻至中度 → 轻度”归一，并在 [src/core/engine.ts](../src/core/engine.ts) 对已有 `BMI` 数值时的体格肥胖表述免报未收录异常、对未落入自动覆盖区间的多条件疾病补充转人工复核提示。
  - 针对意外险怀孕命中 `UW-CC-024` 后仍误报未收录异常「妊娠」的问题，在 [src/core/engine.ts](../src/core/engine.ts) 将命中 `是否怀孕` / `孕期并发症` 规则时的「妊娠」标记为已覆盖。
- **验证证据**：新增 [src/core/__tests__/aiClient.test.ts](../src/core/__tests__/aiClient.test.ts)（11 项）及右束支单测与 Rust 迁移/代理单测，`npm run typecheck`、`npm test`（70/70）、`npm run build`、`cargo check`、`cargo test --lib`（5/5）全部通过；桌面端关闭离线兜底接入真 API Key 实测官方 `体检报告.pdf`（精准命中加费 15% + 除外脂肪肝及其并发症 + 转人工仅留胰腺回声增强与 QRS 时限增宽）、高血压二级 + TI-RADS 4a 抽槽及意外险怀孕（精准除外妊娠期并发症且不误转人工）全部通过。

---

## [2026-12-14] Milestone 4 · Windows 安装包构建与课程交付文档定稿

- **Windows 桌面端正式打包**：执行 `npm run tauri:build` 一次性通过（耗时 1m 18s），产出 NSIS 简体中文安装程序 `src-tauri/target/release/bundle/nsis/UnderLens_0.1.0_x64-setup.exe`（8.66 MiB）及独立可执行程序 `src-tauri/target/release/underlens.exe`（内嵌静态 SQLite、677 条清洗规则、13 病树、裁剪字体与离线 PDF Worker）。
- **课程交付文档定稿**：
  - 新增 [docs/REQUIREMENT.md](./REQUIREMENT.md)（交付物②：需求规格说明书），覆盖业务痛点、角色与流程图、客户端/后台/模型中心全部功能需求、双源清洗与核保口径、金融 AI 合规红线及 4 剧本 + 8 份报告验收矩阵。
  - 新增 [docs/DESIGN.md](./DESIGN.md)（交付物③：系统设计文档），覆盖分层架构图、工程目录、8 表 SQLite 完整 DDL 与 ER 图、27 个 Tauri IPC 契约、确定性 DSL/状态机/裁决流水线/安全防线算法、M3.5 视觉架构及 75 项自动化测试与真机实测验证证据。
  - 将 [docs/PLAN.md](./PLAN.md) 升级为面向小组成员的完整现状快照与工程交接手册（明确区分课程交付物与纯组内工程文档、补齐换机上手指南与组员接棒分工清单，并记录 Android `.apk` 暂待）；同步刷新 [README.md](../README.md) 导航。

---

## [2026-12-14] 桌面端无边框融合式自绘标题栏优化

- **背景**：Windows `.exe` 实机验收时，顶部原生白色系统标题栏破坏了全屏色板与「色盲检查图」点阵圆盘的通顶沉浸感。
- **改动**：
  - [src-tauri/tauri.conf.json](../src-tauri/tauri.conf.json) 与 [src-tauri/capabilities/default.json](../src-tauri/capabilities/default.json)：启用无边框带阴影窗口（`decorations: false`、`shadow: true`），补齐 `core:window:allow-minimize / maximize / unmaximize / toggle-maximize / close / start-dragging` 最小窗口控制权限。
  - 新增 [src/components/ui/WindowControls.tsx](../src/components/ui/WindowControls.tsx) 并接入 [src/App.tsx](../src/App.tsx) 与 [src/index.css](../src/index.css)：将窗口拖拽区（`data-tauri-drag-region`，支持按住拖动、Windows 贴边分屏与双击最大化）与最小化 / 最大化还原 / 关闭三个圆形细线控制按钮无感融入既有顶栏（不增加额外高度；客户端采用半透明纸雾圆胶囊与右下角呼应、核保后台采用 1px 淡竖线与模型入口分隔，关闭按钮悬停呈现专属告警红）；纯浏览器开发模式下自动隐藏。
- **验证证据**：`npm run typecheck`、`npm test`（70/70）、`npm run build`、`cargo check`、`cargo test --lib`（5/5）全部通过；Chrome 实测客户端与核保后台 1380×880 / 1024×700 双分辨率排版与零重叠校验通过；重新执行 `npm run tauri:build` 产出新版 Windows 安装包，并已由用户实机验收通过。

---

## [2026-12-14] 接棒阶段一 · 修正演示中会出错的 5 处结论与界面问题

- **背景**：接棒后实机试跑两个案例，发现结论与交互上的 5 处问题，均会在现场演示时暴露。
- **改动**：
  1. **同病种具体规则优先**（新增业务口径 #8，见 [PLAN.md §4.2](./PLAN.md)）：甲状腺结节 TI-RADS 3 级、8mm 投健康险，原先同时命中 `UW-CC-003`（除外）与 `UW-CC-278`（患有即拒保），按最严取拒保，追问的分级与尺寸形同虚设。现由 [engine.ts](../src/core/engine.ts) 的 `supersedeGenericRules` 让具体规则取代同病种笼统规则，结论为「除外责任（甲状腺癌及其转移）」；被取代的规则写入 `MatchedRuleDetail.overriddenRules`，经 [reportContract.ts](../src/core/reportContract.ts) 的 `formatHitEvidence` 统一显示在结论页、复核页、咨询单与 17+4 报告「命中要素」列。
  2. **“最大结节 8 毫米”不再被登记成新病名**：[diseaseVocabulary.ts](../src/core/diseaseVocabulary.ts) 的 `DESCRIPTIVE_PREFIX` 补充「最大 / 最小 / 较大 / 其中 / 两个…」等尺寸、数量与指代前缀，补充已登记病灶细节时不再误报「规则库未收录的临床异常」并转人工。
  3. **单独追问「是否有并发症 / 是否服药 / 肝功能正常」时，“否”“没有”与快捷按钮能落到对应字段**：原先只认“没有并发症”这类完整说法，点「否」按钮后仍提示缺少该指标。[stateMachine.ts](../src/core/stateMachine.ts) 新增 `DialogMachineState.pendingYesNoSlot` 与 `bindPendingYesNoAnswer`，[ClientWorkspace.tsx](../src/components/ClientWorkspace.tsx) 在抽取后合并该答复。
  4. **高血压 1 级在服药、无并发症投健康险**：规则库没有对应档位（`UW-CC-001` 限未服药，`UW-CC-002` 限 ≥160/100）。修复第 3 项后，系统明确提示「未落入当前险种自动化规则覆盖区间，建议转人工」，不再误报缺信息；是否补充该档位规则留待阶段二按公开资料出处统一扩充。
  5. **结论页下滑时海报文字与透明顶栏重叠**：[DecisionResultPanel.tsx](../src/components/DecisionResultPanel.tsx) 与 [index.css](../src/index.css) 的 `.verdict-top-veil` 改为一离开顶部即以海报底色垫底，进入详情区再换纸色。
- **验证证据**：新增 [phase1Fixes.test.ts](../src/core/__tests__/phase1Fixes.test.ts) 10 项；`npm run typecheck`、`npm test`（80/80）、`npm run build` 全部通过；浏览器模式 1366×800 重跑甲状腺结节与高血压两个案例，结论、确认卡、复核页留痕与顶栏均符合预期。本机未安装 Rust，`cargo check` / `cargo test --lib` 未执行（本次未改动 `src-tauri/`）。

---

## [2026-12-14] 接棒阶段二至四 · 知识库、追问树、规则扩充、结论页、适老化与语音

- **背景**：队友交付信息列出的未完成项（后端规则库扩充、疾病追问收敛树、结论页医学科普）及组内商定的升级方案（结论页“说人话”、长辈模式、语音输入），模型改用阿里云百炼。
- **改动**（设计细节见 [DESIGN.md §8](./DESIGN.md)，需求见 [REQUIREMENT.md §4.4](./REQUIREMENT.md)）：
  1. **国产模型接入与校验**：文字 `qwen3.8-flash`（思考强度关闭）、看报告 `qwen3.8-max`、语音 `qwen3-asr-flash`；用模糊照片对比 5 个看图模型后选定 `qwen3.8-max`。「测试看图模型」改为真的发图（[aiClient.ts](../src/services/aiClient.ts) `pingVisionProvider`）；报告识别新增病名原文依据防线（`keepDiseasesBackedByReport`），并去掉提示词里会被照抄的示例病名。
  2. **医学知识库**：[medical_knowledge.json](../data/medical_knowledge.json) 42 种疾病 + 13 种追问树疾病出处；[verify_knowledge_links.py](../scripts/verify_knowledge_links.py) 联网校验，38 条正文链接有效、30 条改为站内检索链接（当时只核对了链接能否打开，正文与指南名称的核对见下一条记录）；原写死在 `engine.ts` 的 8 篇科普迁入知识库。
  3. **追问树与通用追问**：[build_extra_trees.py](../scripts/build_extra_trees.py) 生成 8 棵高频病追问树（[disease_trees_extra.json](../data/disease_trees_extra.json)），桌面端 [db.rs](../src-tauri/src/db.rs) `seed_extra_diseases` 启动补入；其余疾病走通用追问模板。
  4. **规则扩充与修改记录**：[rules_extra.json](../data/rules_extra.json) 16 条 `UW-PX-*` 规则与防癌险「康宁防癌保」，[projectSeed.ts](../src/core/projectSeed.ts) 启动只补一次；同病种多条加费取最高（业务口径 #9）；[ruleChangeLog.ts](../src/core/ruleChangeLog.ts) + 规则库「修改记录」抽屉。
  5. **结论页**：[customerExplain.ts](../src/core/customerExplain.ts) 生成一句话解释与下一步建议，只显示适用条款，内部规则信息折叠为“核保依据”。
  6. **适老化与语音**：顶栏「大字模式」；职业快捷按钮与“退休 / 个体经营”等说法换算；[voice.ts](../src/services/voice.ts) 录音转 16kHz WAV 后经 `transcribeAudioWithProvider` 识别、填入输入框由客户核对；首次使用弹窗授权、录音不保存；助手回复与结论页可朗读。
  7. **顺带修复**：“体重 130 斤”被当成 130 公斤（BMI 翻倍）；“一米六 / 血压 155、95”等口语无法离线解析。
- **验证证据**：前端 `npm run typecheck`、`npm test`（120/120）、`npm run build` 通过；浏览器版接入真实百炼密钥重跑三个核心场景，结论与 DeepSeek 实测一致；用合成语音模拟麦克风走通“授权 → 录音 → 识别 → 填入输入框 → 抽取”全链路。本机未安装 Rust，`cargo check` / `cargo test --lib` 与桌面端麦克风授权均未验证，需在装有 Rust 的电脑上补跑。

---

## [2026-12-15] 内容核对 · 科普正文、指南名称、规则依据与文档表述

- **背景**：阶段二至四的科普、指南名称与补充规则写完后只检查过链接能否打开，没有对照原文，文档却写成“依据公开权威资料整理”。本次逐条核对并改正。
- **改动**：
  1. **出处**：30 条站内检索链接中 29 条换成讲这种病的正文页，肝内钙化斑没有找到合适的正文页，去掉链接、只列相关指南；国内指南核对名称、发布单位与刊期并更新到较新版本（哮喘 2024 年版、糖尿病 2024 版等），查不到的不再使用。
  2. **科普正文**：对照原文后改写 27 篇，去掉没有依据或过于绝对的说法；窦性心动过缓补充国内 2020 年共识的 50 次/分，BMI 改用国内 24 / 28 标准，空腹血糖受损注明国内外标准差异。
  3. **13 种老师追问树疾病的出处**：原名称是组内填写的，其中《上尿路梗阻与肾积水诊疗共识》《心电图诊断标准专家共识》《心律失常诊疗指南》《腹部超声检查规范指南》查不到，已替换；其余改正发布单位与版本。同步修改 [clean_rules.py](../scripts/clean_rules.py) 与 [disease_trees.json](../data/disease_trees.json)，疾病定义与结论未动。
  4. **规则改错**：`UW-PX-108` 把慢阻肺列为防癌险标准体，与“慢阻肺患者肺癌风险较高”相矛盾，现移出，转人工核保。其余补充规则的描述把“公开依据”与“模拟口径”分开写。
  5. **规则升级**：[projectSeed.ts](../src/core/projectSeed.ts) 支持版本升级，只更新没人改过的旧版规则，保留停用状态。
  6. **文档**：改正剧本 E 的验证状态、看图模型对比的样本量说明与测试项数；新增 [DESIGN.md §8.8](./DESIGN.md) 说明每类内容的来源与核对程度。
  7. **顺带修复**：结论页把“甲状腺结节TI-RADS3级除外规则”的标题截断成“甲状腺结节TI”。
- **验证证据**：`npm run typecheck`、`npm test`（124/124）、`npm run build` 通过；链接核对 101 条，通过 100 条，1 条网页标题只有刊名，人工核对正文无误；浏览器版用离线模式从问询走到结论页，出处显示正确，并实测旧版规则自动升级。注意：已装过旧版桌面程序的电脑，数据库里 13 种老师追问树的出处名称不会自动更新，需用新数据库才会显示新名称。未验证：桌面版（未安装 Rust）、真人麦克风与朗读声音、千问模式下走到结论页。

---

## [2026-12-15] 免安装测试包与测试前自查修复

- **背景**：交给组员做真人测试，需要免安装、能自动接好模型，并附测试方案。编写测试用例时在软件里实际跑了一遍，发现 4 处问题。
- **改动**：
  1. **免安装测试包**：新增 [build_test_pack.py](../scripts/build_test_pack.py)、`scripts/testpack/`（启动程序、说明、测试方案表）与 [localConfig.ts](../src/services/localConfig.ts)，设计与安全措施见 [DESIGN.md §8.9](./DESIGN.md)。
  2. **没答全就说“已采集齐备”**：原来每项基础信息只问一次，客户一句一句回答时，没问到身高体重和病史就收口，还会给出“标准体、没有附加条件”。现在有进展就继续问剩下的，连续两次没有补充才收口，并写明还缺什么；结论页在信息不全时提示“补全后结论可能会变”。
  3. **“想买保险”被当成保险从业（2 类职业）**，“医生说我血压高”被当成医生（3 类）：[normalizer.ts](../src/core/normalizer.ts) 排除这类说法。
  4. **离线模式认不出正在怀孕**：意外险怀孕案例离线时转人工，现与联网时一致，为除外妊娠期并发症。
  5. **离线模式认不出“TI-RADS 三级”这类中文数字分级**，现已识别。
- **验证证据**：`npm run typecheck`、`npm test`（132/132）、`npm run build` 通过；测试包解压到空目录后用自带启动程序运行，测试表里 13 条“问询与结论”用例中除“随便聊别的”外的 12 条、一句一句回答、改规则即时生效、人工复核与导出报告均与预期一致（离线模式）。未验证：真实密钥下的整包运行、真人麦克风、朗读声音、在别人电脑上解压运行。

---

## [2026-12-16] v1.2 针对性优化 · 核保逻辑冲突、核保报告、首页名称与全面回归

- **背景**：以课程验收要求为准做针对性优化，优先保证核保逻辑准确、流程稳定、报告规范。设计见 [DESIGN.md §9](./DESIGN.md)。
- **核保逻辑**
  1. 高血压命中「收缩压≥160 或 舒张压≥100」并加费 20% 后，又提示未覆盖并转人工：引擎只看规则有没有「疾病」字段。新增 [ruleAssociation.ts](../src/core/ruleAssociation.ts)、[riskAssessment.ts](../src/core/riskAssessment.ts)，按规则实际关联的疾病判断。寿险、意外险都受影响，已一并修复；规则数据未改。
  2. 「标准体承保」与「转人工」同时出现（如寿险高血压没说血压）：还有人工判断事项时结论改为「转人工」。
  3. 血压 170/110、空腹血糖 11 但客户没说有病，直接判标准体：改为转人工并说明原因。
  4. 寿险「乙肝」对不上规则库的「乙型病毒性肝炎」，误报未收录：补同义词。
  5. 意外险客户说有高血压时不问血压、信息够了还继续问并发症：改为只问会影响结论的指标。
  6. BMI 32.5 落在 27–32 与 33 以上两档之间，直接判标准体：改为转人工。
- **信息采集**
  7. 更正血压后高血压分级不更新；“不是糖尿病，是高血脂”撤不掉糖尿病：已修复，大模型路径同样支持。
  8. “TI-RADS 3 类”被当成 3 类职业；“我爸有糖尿病，我自己没有”“还没确诊糖尿病”被记成本人患病；“体重一百七”（斤）被当成 170 公斤：已修复。
  9. 中文数字的年龄、体重、血压，以及“都不沾”“药没断过”等说法离线读不出来：已补充。
  10. 大模型返回空值会冲掉已采集信息、返回约定外字段会混进案件：新增 [remoteFacts.ts](../src/core/remoteFacts.ts) 白名单。
  11. 问到轮次上限时谎称“已收集到足够信息”：改为列出没问到的内容。
  12. 第三组盲测又发现几处会记错的说法，已修复：“医生没开药”被当成职业是医生；“我同事有甲亢，我自己没病”“冠心病是我爸的，我没有”记到客户头上；“我不喝酒”之后再说“其实会喝一点”改不过来；“查出来快六年了，最近半年停药”被记成确诊不到 1 年。
- **报告与咨询单**
  13. 核保报告增加风险点标注、缺失信息与转人工原因、问答摘要；预览与 HTML 归档共用 [reportDocument.ts](../src/core/reportDocument.ts)；优化 A4 分页。
  14. 客户咨询单去掉规则编号、命中要素与内部口径说明，补上需核保员确认的原因。
  15. 复核页列出转人工原因与缺失信息，与报告同源。
- **首页**
  16. 窗口较窄时产品名称出现省略号：字号随宽度调整，放不下则换行；顺带修复窄窗口「开始预核保」文字超出圆钮、最小窗口产品说明被遮挡。
- **测试工具**：新增 [eval_extraction.ts](../scripts/eval_extraction.ts)（抽取准确率）与 [eval_dialogue.ts](../scripts/eval_dialogue.ts)（对话轮次）。
- **验证证据**：`npm run typecheck`、`npm test`（185/185）、`npm run build` 通过；用最终构建在 Chrome 里走完 22 个案件并核对四处一致，测试改判、改规则、停用规则、导出，全部通过，控制台无报错；10 份样例的 17+4 字段逐项与案件数据核对一致。离线抽取三组盲测首次成绩 85.3%、81.8%、83.8%，未达到 90%。
- **未验证**：真实大模型（没有可用密钥）、桌面版（没有 Rust）、真人麦克风与朗读声音。

---

## [2026-12-16] 医学科普与医学知识库页面

- **背景**：知识库已有 55 种内容，但只能在结论页按病显示，客户、销售和核保员都没法主动查。
- **改动**（设计见 [DESIGN.md §9.7](./DESIGN.md)）：
  1. 顶部新增「医学科普」，给客户看；核保工作台新增「医学知识库」，给核保员和销售用。两处分开，内部规则不出现在客户页面。
  2. 讲解单可打印为一页 A4，可附名片；讲解词可一键复制。
  3. 确认卡片里的疾病可当场点开科普；从问询切到医学科普再回来，对话和已填信息都在。
  4. 咨询单在客户没有疾病时，不再显示“医学科普（0 篇）”和空的资料选项。
  5. 源码运行时可自动接入模型：密钥写在本机 `.env.local`，由 [vite.config.ts](../vite.config.ts) 只在本机提供给页面，不进仓库和构建产物。
  6. [build_test_pack.py](../scripts/build_test_pack.py) 加 `--with-key`，用本机已填的密钥另外生成队友包；普通测试包仍不含密钥。
- **未改动**：规则数据、知识库正文与核保结论的计算。`engine.ts` 只把合并出处的一小段抽成共用函数。
- **验证证据**：`npm run typecheck`、`npm test`（204/204）、`npm run build` 通过；用 Edge 无界面模式逐篇打开 55 种内容，1024×700、1380×880、1920×1080 等窗口与大字模式下没有文字溢出，控制台无报错；55 份讲解单导出 PDF 均为一页。
- **联网通道**：用假密钥实测，源码版与解压后的队友包都自动切到联网模式，请求到达阿里云百炼后因密钥无效被拒（401），并自动回退本地抽取；构建产物里搜不到密钥。
- **未验证**：真实密钥下的效果（本机没有密钥）、朗读声音、真实打印机、桌面版（没有 Rust）。

---

## [2026-12-16] PR #1 评审收尾、桌面端老库升级与 17+4 报告开关

- **背景**：对队友提交的 v1.2 PR #1 进行完整代码审查、补跑 Rust 编译与单测，并逐项落实评审拍板结论（无边框桌面顶栏实机验收通过、放行 `MIST` / `REED` 扩展色板、保留防癌险与 16 条扩展规则及评测日志目录）。
- **改动**：
  1. **核保报告审核补充可选开关**：[reportDocument.ts](../src/core/reportDocument.ts) 新增 `includeAudit`（默认 `true`）与 `hasAuditSupplements`，[UnderwritingReportModal.tsx](../src/components/admin/UnderwritingReportModal.tsx) 预览左侧新增「附上审核补充（风险点 / 缺失项 / 问答摘要）」复选框，取消勾选后 PDF 打印与 HTML 归档均严格回归原始 17+4 单页模板（仍可独立控制人工复核签注）。
  2. **修复重置规则库导致防癌险规则真空**：[App.tsx](../src/App.tsx) 的 `handleResetRulesSeed` 在恢复 677 条课程清洗规则后，同步恢复 16 条项目组扩展规则（共 693 条）；同步更新 [RuleLibraryView.tsx](../src/components/admin/RuleLibraryView.tsx) 提示文案与 [projectSeed.ts](../src/core/projectSeed.ts) 说明。
  3. **桌面端老库追问树自动同步**：[src-tauri/src/db.rs](../src-tauri/src/db.rs) 将 `seed_diseases_if_empty` 与 `seed_extra_diseases` 合并为幂等 UPSERT `sync_seed_diseases`，确保旧版桌面端 SQLite 升级启动时，既补齐 8 棵新追问树，也自动将 13 棵课程追问树的权威出处名称刷新为最新核对版本。
  4. **文档口径同步**：刷新上文无边框安装包实机验收状态，并在 [PLAN.md](./PLAN.md) 同步扩展色板口径与 Rust 门禁状态。
- **验证证据**：新增前端报告开关测试（[caseAudit.test.ts](../src/core/__tests__/caseAudit.test.ts)）与 Rust 老库追问树升级单测（[db.rs](../src-tauri/src/db.rs)）；`npm run typecheck`、`npm test`（205/205）、`npm run build`、`cargo check`、`cargo test --lib`（6/6）全部通过；版本号同步升至 `1.2.0` 并执行 `npm run tauri:build` 成功产出新版 Windows 安装程序 `src-tauri/target/release/bundle/nsis/UnderLens_1.2.0_x64-setup.exe`（8.71 MiB），合入 `main`、推送 `v1.2.0` Tag 并已完成 GitHub Release 正式发布。
