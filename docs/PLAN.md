# 核镜（UnderLens）— 项目现状快照、工程手册与组员交接指南（PLAN & HANDOFF）

> **最后更新**：2026-12-16  
> **文档性质**：**纯组内工程交接与现状快照文档（不作为提交给老师的课程交付物）**  
> **适用对象**：接棒参与后续精修、测试、文档润色与答辩准备的小组成员（以及辅助协作的 AI Agent）  
> **核心工程原则**：AI 仅负责自然语言理解、多模态抽槽与交互引导；核保裁决权 100% 锁定在本地确定性规则引擎与可配置规则库；业务逻辑（`src/core/`、`src/services/`、`src-tauri/`）与表现层（`src/components/`）严格解耦。

---

## 1. 给接棒组员的一页速览（项目现状快照）

### 1.1 项目现在做到哪了？
> 本节是 12 月 14 日交接时的快照，之后的变化见本节末尾的 C（v1.1）与 D（v1.2）：现在是 v1.3（`feat/v1.3` 分支，见 [CHANGE_LOG.md](./CHANGE_LOG.md)）：6 款产品、891 条规则、21 棵追问树、28 套 294 项前端测试；Windows 安装包目前是 GitHub Release 上的 `v1.2.0`，v1.3 待重新打包（版本号已改为 1.3.0，Rust 侧没有新改动）。

截至 **2026-12-14**，本项目的主干开发、视觉体系重做、真 API Key 实机联调、Windows 安装包打包与课程核心文档初版已全部完成并收敛至单分支 `main`（整体进度约 **95%**）：

- **前端 + 后端全业务闭环（M1–M3，已验收）**：
  - 677 条清洗融合后的零冲突规则库 + 13 种疾病精细追问树 + 158 条同义词字典；
  - 客户端闭环：5 款产品选品 → 混合多轮问询 / 追问树快捷胶囊 / PDF 与图片体检报告解析 → 必经确认卡片 → 确定性结论溯源 + 权威出处医学科普 + 核保资料清单 + 可附销售电子名片的咨询单导出；
  - 核保后台 4 栏：概览点阵图 / 规则库（多维筛选、AND+OR 无代码编辑器、交互式条件自测沙箱、10 列 Excel 模板 & JSON 热替换、重置基线）/ 产品管理 / 核保结论台账（多轮对话回放、人工确认/改判结论与三项条款、1:1 标准 17+4 核保结论 PDF 报告导出）。
- **全站视觉体系与交互打磨（M3.5 + 无边框自绘顶栏，已完工）**：
  - 以体检「色盲检查图」为意象重做双端界面，自研全套纸面浮层（抽屉、确认纸卡、纸面下拉、可搜索模型选择框），全站 0 处原生 `window.confirm` 与原生 `<select>`，适配 1024×700 至 2K 全屏；
  - 桌面端采用无边框通顶设计（`decorations: false`），将窗口拖拽区与最小化/最大化还原/关闭按钮直接融合进现有顶栏（`WindowControls.tsx`），消除 Windows 原生白条刘海。
- **多模型中心与真 API Key 实机联调（M4，已验收）**：
  - 支持类 CC-Switch 多 OpenAI 兼容网关配置、一键 `GET /models` 拉取模型并搜索点选（保留手填兜底）、温度留空兼容思考模型、标准 `reasoning_effort`、防重复 `Bearer ` 鉴权、`<think>` 块剥离及远端烟酒/癌症去重防线；
  - 关闭离线兜底接入真实网关（`deepseek/deepseek-v4.1-flash`）实机跑通官方 `体检报告.pdf`、高血压二级 + TI-RADS 4a + 烟酒隔离、意外险怀孕三大核心场景；
  - 全量质量门禁全绿：**Vitest 70/70 + Rust Cargo 5/5 = 75 项自动化测试全通过**。
- **桌面端打包与发布（M4，已验收）**：
  - Windows NSIS 中文安装程序已构建并通过实机验收：`src-tauri/target/release/bundle/nsis/UnderLens_0.1.0_x64-setup.exe`（8.67 MB），同目录另有便携可执行程序 `src-tauri/target/release/underlens.exe`（19.37 MB）；
  - 已打 `v0.1.0` Git Tag 并推送至远端，供发布 GitHub Release；
  - **Android `.apk` 打包暂待**（列为可选加分拓展项，当前未执行，不影响课程主线交付）。
- **课程文档定稿（M4，初版已成稿）**：
  - 交付物② [REQUIREMENT.md](./REQUIREMENT.md)（需求规格说明书）与交付物③ [DESIGN.md](./DESIGN.md)（系统设计文档）均已成稿并严格对齐现行代码与数据库。

### 1.2 仓库文档分工（提交作业时切勿混交！）

| 文档路径 | 性质 | 用途与处理方式 |
| :--- | :---: | :--- |
| [docs/REQUIREMENT.md](./REQUIREMENT.md) | **课程交付物 ②** | 需求规格说明书，可直接排版导出 Word / PDF 交老师 |
| [docs/DESIGN.md](./docs/DESIGN.md) | **课程交付物 ③** | 系统设计文档（含架构图、ER 图、DDL、IPC 与测试矩阵），可直接排版导出 Word / PDF 交老师 |
| [docs/PLAN.md](./PLAN.md)（本文档） | **纯组内工程文档** | 项目现状快照、工程手册、换机上手与交接清单，**不交给老师** |
| [docs/CHANGE_LOG.md](./CHANGE_LOG.md) | **纯组内工程文档** | 88 条规则清洗审计明细与各里程碑开发留痕，供撰写答辩 PPT / 论文素材引用，**不直接交给老师** |
| [docs/PROJECT_CHARTER.md](./docs/PROJECT_CHARTER.md) | **纯组内立项基线** | 项目立项方案、课程原始 9 份资料索引与黄金剧本基准，**不直接交给老师** |
| [README.md](../README.md) | 仓库门面 | GitHub 仓库入口、快速启动命令与文档导航 |

### 1.3 交给小组成员接棒的清单（剩余 5% 必做 + 开放精修空间）

#### A. 课程提交必做善后（交作业前必须补齐）
1. ~~导出核保报告样例~~：已完成，5 个险种（含防癌险）各标准体与非标准体，共 10 份，见 [REQUIREMENT.md §7.3](./REQUIREMENT.md)。
2. **排版与美化课程文档导出稿**：
   - 审阅并按课程格式要求将 [REQUIREMENT.md](./REQUIREMENT.md) 与 [DESIGN.md](./DESIGN.md) 导出为排版精美的 Word / PDF（可插入软件真实运行截图、17+4 报告样张与答辩架构图）。
3. **答辩 PPT、演示脚本与分工演练**：
   - 对照 [PROJECT_CHARTER.md](./PROJECT_CHARTER.md) §6 的 **4 条黄金验收剧本** 排练现场演示（答辩前建议打开软件右上角「离线演示」开关作防断网护身符；若演示剧本 D 导入官方 `rule_template_规则模版.xlsx`，须先修改样例数值，因其原 3 条与库内 `UW-CC-666`～`668` 完全一致）。

#### B. 欢迎组员大刀阔斧精修 / 扩展的开放方向
软件现已具备完整可用的底盘，以下方向非常适合组员按自己对保险业务或前端/数据/后端的理解继续打磨或大改：
- **功能与数据深化**：扩充更多真实险种规则（如防癌险产品落地、`作业材料.xlsx` 之外的慢病追问树）、增强核保后台统计看板（按险种/时间维度趋势分析、案件批量导出 Excel 台账）、补充历史案件导出归档或多人核保角色权限演示。
- **体验与交互精修**：体检报告多页预览与原文高亮溯源、客户端历史会话回看/续聊、对话过程流式打字机反馈、前端构建产物按需懒加载减包（当前主 JS 约 1.78 MB）。
- **多端拓展（暂待）**：视时间与兴趣推进 **Android `.apk` 打包**（当前已预留 Tauri 2 移动端入口宏，暂待实施）。

#### D. 2026-12-16 针对性优化已完成（v1.2）

- 已完成：核保覆盖判断与转人工原因、核保报告审核补充内容、首页产品名称、客户更正与口语识别、大模型返回内容白名单、5 险种 10 份样例报告、测试记录。详见 [CHANGE_LOG.md](./CHANGE_LOG.md) 与 [DESIGN.md §9](./DESIGN.md)。
- **还要做**：填好密钥后跑 `scripts/eval_extraction.ts -- --llm` 得到大模型抽取准确率；真人实测桌面版语音与朗读（Windows `v1.2.0` 安装包已于 2026-12-16 重新打包完成）。

#### C. 2026-12-14 接棒升级已完成（v1.1）
- 已完成：同病种规则冲突消解、医学知识库（42 种 + 出处联网校验）、8 棵高频病追问树与通用追问模板、16 条补充规则与防癌险产品、规则修改记录、结论页“说人话”、大字模式、职业点选、语音输入与朗读、国产模型（阿里云百炼）接入与看图模型实测选型。详见 [CHANGE_LOG.md](./CHANGE_LOG.md) 与 [DESIGN.md §8](./DESIGN.md)。
- **Rust 端补跑与打包结果**：`cargo check`、`cargo test --lib`（6/6）与 `npm run tauri:build`（`UnderLens_1.2.0_x64-setup.exe`，8.71 MiB）已于 2026-12-16 全部完成，且 `db.rs` 已升级为启动自动同步全部 21 棵追问树（老库权威出处同步刷新）；剩余项仅真人实测桌面版麦克风授权与朗读。
- **推荐模型配置**：在「接入模型」里选「阿里云百炼 / 通义千问」，对话模型 `qwen3.8-flash`、看报告模型 `qwen3.8-max`、思考强度设为“关闭”；语音模型留空即默认 `qwen3-asr-flash`。

---

## 2. 组员换机 10 分钟上手工程手册

### 2.1 环境前置依赖
1. **Node.js 20+**（带 `npm`；发起人本机 `pnpm` 缓存异常，项目统一使用 `npm` 和 `package-lock.json`）。
2. **仅需浏览器调试前端 UI（不改 Rust / 不打 exe）**：只需 Node.js，无需装 Rust！
3. **需要运行桌面端或打包 `.exe`**：额外安装 Rust（`rustup`）、Visual Studio Build Tools（C++ 桌面开发工具集）及 Windows WebView2（Win10/11 通常自带）。

### 2.2 换电脑后必须注意的一处本地配置！
> **重要提醒**：`package.json` 中的 `"tauri"` 脚本目前指向发起人本机补丁版 CLI 绝对路径：  
> `"tauri": "E:/devtools/tauri-cli-src/tauri-cli-2.12.1/target/release/cargo-tauri.exe"`  
> **组员在自己电脑跑桌面端或打包时**：请安装官方 CLI（`npm i -D @tauri-apps/cli@2` 或 `cargo install tauri-cli@^2`），并将本地 `package.json` 的 `"tauri"` 临时改为 `"tauri"` 即可（切勿将个人绝对路径反向覆盖提交）。

### 2.3 常用开发、测试与打包命令（Windows PowerShell）

```powershell
# 1. 安装依赖（国内若慢可加 --registry=https://registry.npmmirror.com）
npm install

# 2. 纯浏览器模式热更新（最快改 UI；数据暂存 localStorage，无需 Rust）
npm run dev

# 3. 桌面端完整模式（含 Rust 本地 SQLite 与无 CORS AI 代理）
npm run tauri:dev

# 4. 提交前必跑全套质量门禁（5 项全绿才允许提交）
npm run typecheck
npm test
npm run build
Set-Location src-tauri; cargo check; cargo test --lib; Set-Location ..

# 5. 打包 Windows 独立安装程序 (.exe)
#    产出位于 src-tauri/target/release/bundle/nsis/UnderLens_1.3.0_x64-setup.exe
npm run tauri:build

# 6. 重跑规则清洗脚本（只读读取上级目录课程原始 Excel，平时无需运行）
npm run clean:rules

# 7. 重新裁剪界面中文字体（仅扩充生僻字库时需要，依赖 Python fonttools + brotli）
python scripts/build_fonts.py
```

### 2.4 本机数据、密钥与原始课程材料位置
- **桌面端本地 SQLite 文件**：`%LOCALAPPDATA%\com.cufe.underlens\underlens.db`（删除该文件后重启软件即可恢复全新初始数据库）。
- **大模型 API Key**：点击软件顶栏「接入模型」配置，仅存本机 SQLite，**绝对禁止写入源码或提交 Git**。未配置 Key 时开启「离线演示」可完整走通全流程。
- **原始只读课程材料**：位于仓库同级上级目录（见 [PROJECT_CHARTER.md §2.3](./PROJECT_CHARTER.md)），清洗脚本已将结果静态产出至 `data/`，平时开发运行软件**不依赖**原始 Excel 文件存在。

---

## 3. 代码地图与技术架构速查

详细架构图、完整 8 表 SQLite DDL、27 个 Tauri IPC 命令及算法细节请直接阅读 [DESIGN.md](./DESIGN.md)，这里列出改代码时最常用的定位索引：

| 你想改什么 | 直接找这些文件 |
| :--- | :--- |
| 顶栏双端切换、全局状态、模型入口 | [src/App.tsx](../src/App.tsx) |
| 客户端三幕流程（选品 → 问询/上传 → 确认卡 → 结论 → 咨询单） | [src/components/ClientWorkspace.tsx](../src/components/ClientWorkspace.tsx)、`src/components/client/`、[FactsConfirmationCard.tsx](../src/components/FactsConfirmationCard.tsx)、[DecisionResultPanel.tsx](../src/components/DecisionResultPanel.tsx)、[ConsultationExportModal.tsx](../src/components/ConsultationExportModal.tsx) |
| “我的”页面、助手说话风格、使用前同意 | `src/components/me/`、[persona.ts](../src/core/persona.ts)、[consent.ts](../src/core/consent.ts)、[serviceTexts.ts](../src/core/serviceTexts.ts) |
| 补资料往来、以后怎样会更好、复查提醒、家人档案 | [caseExchange.ts](../src/core/caseExchange.ts)、[improvement.ts](../src/core/improvement.ts)、[reminders.ts](../src/core/reminders.ts)、[family.ts](../src/core/family.ts) |
| 改规则先看影响、办理情况看板 | [ruleImpact.ts](../src/core/ruleImpact.ts)、[operations.ts](../src/core/operations.ts) |
| 核保后台四栏（概览 / 规则库 / 产品 / 人工复核与 17+4 报告） | `src/components/admin/`（[AdminWorkspace.tsx](../src/components/admin/AdminWorkspace.tsx)、[RuleLibraryView.tsx](../src/components/admin/RuleLibraryView.tsx)、[RuleEditorModal.tsx](../src/components/admin/RuleEditorModal.tsx)、[CaseReviewView.tsx](../src/components/admin/CaseReviewView.tsx)、[UnderwritingReportModal.tsx](../src/components/admin/UnderwritingReportModal.tsx)） |
| 模型接入抽屉、纸面浮层、色盲检查图点阵引擎 | [ProviderSwitchDrawer.tsx](../src/components/ProviderSwitchDrawer.tsx)、`src/components/ui/`、`src/components/plate/`、[src/index.css](../src/index.css) |
| 确定性规则引擎、DSL、条款汇总、17+4 契约 | [engine.ts](../src/core/engine.ts)、[dsl.ts](../src/core/dsl.ts)、[policyTerms.ts](../src/core/policyTerms.ts)、[reportContract.ts](../src/core/reportContract.ts) |
| 对话状态机、疾病识别词表与烟酒防线 | [stateMachine.ts](../src/core/stateMachine.ts)、[diseaseMentions.ts](../src/core/diseaseMentions.ts)、[diseaseVocabulary.ts](../src/core/diseaseVocabulary.ts)、[normalizer.ts](../src/core/normalizer.ts) |
| Excel/JSON 规则热替换、官方体检样本识别 | [excelCodec.ts](../src/core/excelCodec.ts)、[jsonRuleCodec.ts](../src/core/jsonRuleCodec.ts)、[examReport.ts](../src/core/examReport.ts) |
| 云端大模型 Prompt、抽槽合并、`/models` 拉取、PDF 解包 | [aiClient.ts](../src/services/aiClient.ts)、[pdfExamParser.ts](../src/services/pdfExamParser.ts)、[repository.ts](../src/services/repository.ts) |
| Rust SQLite 8 表建库/迁移/CRUD 与无 CORS 代理 | [src-tauri/src/db.rs](../src-tauri/src/db.rs)、[src-tauri/src/ai_proxy.rs](../src-tauri/src/ai_proxy.rs)、[src-tauri/src/lib.rs](../src-tauri/src/lib.rs) |

---

## 4. 必须守住的硬规矩、已拍板业务口径与设计红线

### 4.1 工程与合规红线（改代码绝不能破）
1. **裁决权红线**：大模型只负责抽槽与多模态识别，**严禁让大模型输出或决定核保结论**。
2. **合规与 17+4 模板红线**：
   - 必须保留：客户信息确认卡片、固定免责声明、`AI 生成·仅供参考` 微标、人工复核环节、手机号脱敏（`138****0001`）；
   - 17+4 标准核保报告的字段、白底黑灰表格、微软雅黑字体及打印隔离类名（`print-report-sheet`、`print-keep-together`）不可破坏。
3. **Git 与协作红线**：
   - API Key 严禁进代码或 Git；
   - 提交前禁用 `git add -A`（防止把本机未跟踪的 `.claude/` 等工具目录误提交）；
   - 在特性分支开发，跑完 5 项质量门禁后再合并至 `main` 并推送。

### 4.2 已拍板的 9 条核心核保业务口径
| # | 已拍板口径 | 工程原因与防踩坑说明 |
| :---: | :--- | :--- |
| 1 | **烟酒生活习惯严格隔离** | 原始规则表 R676–678 误将吸烟/饮酒填进疾病列；本地与远端抽取均严禁把「吸烟/饮酒」塞入 `diseases`（否则健康险按 `UW-CC-661` 直接误拒），且绝不误伤「酒精性脂肪肝」。 |
| 2 | **自动判拒保/延期不带出不适用条款** | 自动判拒保清掉加费/除外/延期；延期承保只保留延期月数；所有命中规则明细照常保留供追溯。 |
| 3 | **人工改判条款联动校验** | 仅「人工调整」可偏离系统结论并同步修改加费/除外/延期，不适用项清为 `-`；改选「已确认/退回待复核」自动恢复系统原判；系统原判始终显示在报告签注中。 |
| 4 | **未收录病名一律转人工** | 规则库以外的病名按原话登记并转人工，结论页与 17+4 报告明确标注「转人工（规则库未收录）」，绝不误写成标准体。 |
| 5 | **32 种部位恶性肿瘤归类拒保** | 除甲癌与单列癌种外，肺癌/胃癌/肝癌/淋巴瘤等归入「除甲癌外的恶性肿瘤」拒保；原位癌与癌前病变转人工；后台新建具体癌种规则时以具体病名为准；本地与远端合并自动去重。 |
| 6 | **右束支传导阻滞独立转人工** | 将「右束支 / 不完全性右束支 / 完全性右束支传导阻滞」拆出原名走转人工，不再连坐原表「束支传导阻滞（多束支）」拒保。（v1.3 起改为单独的规则，使用者已确认采用，见 [CHANGE_LOG.md](./CHANGE_LOG.md)） |
| 7 | **孕产与 BMI 覆盖不误报未收录** | 命中 `是否怀孕` / `孕期并发症` 规则时视为已覆盖「妊娠」；已有 `BMI` 数值时「肥胖/超重/体重指数增高」交由 BMI 规则评估，不重复报为未收录临床异常。 |
| 8 | **同病种具体规则优先于笼统规则**（2026-12-14 新增） | 同一疾病既命中带细分指标的具体规则（如 `UW-CC-003` TI-RADS 3 级 ≤10mm 除外），又命中仅凭病名的笼统规则（如 `UW-CC-278` 患有甲状腺结节即拒保）时，以具体规则为准，笼统规则不参与结论聚合，但作为「已取代同病种笼统规则」留痕在结论页、复核页与 17+4 报告的命中要素中。未命中任何具体规则时笼统规则照常兜底；不同疾病之间仍取最严结论。实现见 `engine.ts` 的 `supersedeGenericRules`。 |
| 9 | **同病种加费只取最高**（2026-12-14 新增） | 同一疾病命中多条加费规则（如 160/100 同时命中按数值的 `UW-CC-002` 与按分级的 `UW-PX-004`）时只保留比例最高的一条，其余作为“同病种重复加费”留痕；不同疾病之间的加费照常累加。 |

### 4.3 M3.5 视觉语言规矩（后续改界面须遵守）
| 规矩 | 说明 |
| :--- | :--- |
| **意象是「色盲检查图」** | 圆点里藏字；五款产品各藏一字（家、安、守、行、福），六种结论各有一字一色；后台新增产品自动取首汉字。 |
| **圆的可按，方的是纸** | 按钮、选中点、开关皆圆；内容直接排在页面或直角纸面上；不用圆角边框卡片，不用彩色小标签块。 |
| **颜色表示“正在看什么”** | 整块底色随产品、结论或后台栏目切换；正文恒为墨色，主体避开传统软件默认科技蓝（允许色盲检查图点阵体系内的低饱和灰蓝/靛蓝扩展色板，如 `MIST` / `REED`）；前背景明度差符合红绿色盲可辨要求且一律附文字。 |
| **尺寸随 `--u` 缩放** | 字号与间距一律用 `--u` 和语义字号令牌（`text-fine` / `text-note` / `text-body` 等），不写死像素；打印时 `--u` 恒为 `1px`。 |
| **浮层与布局铁律** | 外层容器用 `overflow: clip`（不用 `hidden` 防被点阵图顶歪）；抽屉/下拉/弹窗一律 `createPortal` 挂 `body` 并在捕获阶段拦截 `Esc` 分层关闭；自定义样式须放进 `@layer base` / `@layer components`。 |

---

## 5. 环境踩坑速查与已知边界

### 5.1 已踩过并解决的环境/工程坑
| 现象 | 根因与解法 / 接手注意事项 |
| :--- | :--- |
| 改了 Rust 代码后桌面端报错 | 前端 HMR 不会重编 Rust；改动 `src-tauri/` 后若未自动重启，须关闭窗口重跑 `npm run tauri:dev`。 |
| 启动报 1420 端口被占用 | Vite 固定 `strictPort: 1420`；先停掉已打开的 `npm run dev` 或预览服务。 |
| Windows Vite 报 `EBUSY ... underlens_lib.dll` | 已在 [vite.config.ts](../vite.config.ts) 配置 `server.watch.ignored: ['**/src-tauri/**']`，勿删。 |
| Excel 导回规则翻倍、加费累加 | 10 列模板无编号，导入必须经过 [excelCodec.ts](../src/core/excelCodec.ts) 的 `reconcileImportedRules` 对账沿用原编号，不可绕过直接写库。 |
| 打印多出空白页或带灰色遮罩 | 依赖 [src/index.css](../src/index.css) 的 `@media print` 与 `.print-report-sheet` 隔离规则，改动预览弹窗时必须保留该类名。 |
| GitHub 推送报 `GH007`（private email） | 发起人仓库本地设了 GitHub noreply 邮箱；组员如遇同类报错可单独在本仓库配置 `git config --local user.email`。 |
| 自动化截图走查用 Edge 假死 | 本机无头 Edge 约 10 秒停出图，自动化脚本请使用 Chrome。 |

### 5.2 已知能力边界与待后续优化项
1. **离线兜底模式识别范围有限**：
   - 非官方体检单在纯离线（未填 Key）时只读 PDF 带标签的身高/体重/BMI/血压/性别，图片扫描件需接入视觉模型；
   - 离线对话不识别无典型词尾的罕见说法，近视/散光/失眠/痛经/早产/剖腹产有意忽略；说“我爸有糖尿病”未明说“家族史”时会记在被保人名下（可在确认卡删去）；
   - 中文数字分级（“高血压二级”）、带字母结节分级（“TI-RADS 4a”）与意外险“怀孕”的 `isPregnant` 槽位在纯离线模式受限，**接入真模型 Key 后均已实测通过**。
2. **远端模型适配提示**：不同厂商/中转站的视觉模型对非标扫描体检件识别质量有差异；推理/思考模型务必将抽屉内「温度」留空（不传）并将「思考强度」保持默认不传或设为 `none/low`，演示前先点一次「测试对话连通 / 测试看图模型」。
3. **前端单包体积偏大**：`vite build` 主 JS 约 1.78 MB（含 `xlsx`、`pdfjs-dist` 与静态规则 JSON），另含 4.3 MB 离线字体；桌面端本地加载无明显体感卡顿，后续可做路由与依赖按需分包优化。
4. **Android `.apk` 暂待**：当前仅产出并验证 Windows `.exe` 安装包，Android `.apk` 打包暂未推进。

---

## 6. 里程碑完整完成记录

- [x] **前置 · 数据清洗与双源融合**：683 → 677 条零冲突规则 + 13 病追问树 + 158 条同义词 + 88 条审计事件。
- [x] **Milestone 1 · 工程脚手架 + SQLite 基座 + 确定性引擎**：Tauri 2 + Rust 8 表建库 + `src/core/` 领域层与核心单测。
- [x] **Milestone 2 · 多模型配置中心 + 客户端闭环**：选品 → 混合问询/体检解析 → 确认卡 → 结论/科普/资料清单/咨询单导出。
- [x] **Milestone 3 · 核保后台闭环 + 17+4 标准 PDF 报告**：4 栏工作台、AND/OR 规则编辑器与自测沙箱、Excel/JSON 热替换、人工复核与 17+4 打印。
- [x] **Milestone 3.5 · 全站视觉重构与多轮细节打磨**：色盲检查图视觉语言、自定义纸面浮层、后台侧栏重心校准、多分辨率与 1024px 适配。
- [x] **Milestone 4 · 模型中心升级、真 Key 实机联调、Windows `.exe` 出包与课程文档定稿**：
  - [x] `/models` 拉取可搜索选模、温度留空与标准思考强度、老库无损迁移、远端烟酒过滤与癌症去重、右束支拆出转人工。
  - [x] 真 API Key（关闭离线兜底）实机跑通官方 `体检报告.pdf`、高血压二级 + TI-RADS 4a、意外险怀孕并完成 Prompt 与引擎校准（75 项单测全绿）。
  - [x] Windows NSIS 安装包构建并经实机验收：`UnderLens_0.1.0_x64-setup.exe`（8.67 MB，含无边框融合自绘顶栏）。
  - [x] 课程交付物② [REQUIREMENT.md](./REQUIREMENT.md) 与交付物③ [DESIGN.md](./DESIGN.md) 定稿。
  - [x] 已收敛单 `main` 分支并推送 `v0.1.0` Tag 至 GitHub。
  - [x] 导出 5 险种 10 份核保报告样例（交付物④，成稿 PDF 由小组成员汇总归档）；
- [x] **Milestone 5 · 队友 PR #1（v1.1 / v1.2）验收合入、桌面端补齐与 `v1.2.0` 正式发布（2026-12-16 结项）**：
  - [x] 审阅并合入 PR #1：6 款产品（含「康宁防癌保」）、693 条规则、21 棵追问树、55 种疾病科普/医学知识库双端页、大字适老模式与语音输入/朗读。
  - [x] 落地评审收尾：17+4 核保报告审核补充打印开关、重置规则库同步恢复 677+16 规则、Rust 老库追问树权威出处自动 UPSERT 同步；全量 211 项自动化测试（Vitest 205 + Cargo 6）通过。
  - [x] 打包新基线 Windows 安装程序 `UnderLens_1.2.0_x64-setup.exe`（8.71 MiB），推送 `main` 与 `v1.2.0` Tag 并完成 GitHub Release 发布。
  - [ ] 课程提交前最后文书准备：文档导出排版、收齐 10 份核保报告成稿 PDF 与答辩演练（Android `.apk` 暂待）。
