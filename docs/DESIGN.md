# 核镜（UnderLens）— 智能预核保工作台系统设计文档（DESIGN）

> **课程背景**：《保险运营程序设计与实践》模块 3 · Vibe Coding 实践（瑞泰人寿保险有限公司命题）  
> **文档性质**：课程交付物 ③ · 系统架构与详细设计文档  
> **适用版本**：v1.2（Tauri 2.12.1 + React 19 + TypeScript + Rust / SQLite）  
> **最后更新**：2026-12-16

---

## 1. 总体技术架构与选型决策

### 1.1 技术栈选型

| 架构层级 | 核心技术选型 | 工程选型理由与职责边界 |
| :--- | :--- | :--- |
| **桌面容器与原生壳层** | **Tauri 2 (`2.12.1`) + Rust + WebView2** | 相比 Electron 内存占用低、Windows NSIS `.exe` 安装包轻量；静态链接原生能力，中文课程路径下零原生模块编译问题；支持未来扩展 Android `.apk` |
| **前端应用与表现层** | **React 19 + TypeScript 5.8 + Vite 6 + Tailwind CSS v4** | 强类型保证前后端 IPC 契约与核心引擎结构一致；开发期可独立在浏览器中秒级热更新调试，与桌面端共享 100% UI 代码 |
| **本地持久化数据库** | **Rust `rusqlite`（bundled 静态编译 SQLite 3）** | 单文件零外部依赖，WAL 模式支持高可靠读写；原生免疫中文目录路径；纯浏览器开发模式自动降级至 `localStorage` 兼容层 |
| **确定性核保领域层** | **纯 TypeScript 领域引擎（`src/core/`）** | 与 React UI 和网络层完全解耦，集中封装 DSL 编解码、AND/OR 规则求值、同义词归一化、疾病识别、疾病追问树、混合对话状态机、Excel/JSON 热替换与 17+4 报告契约，支持 Vitest 毫秒级独立单元测试 |
| **多模型代理网关** | **Rust `reqwest`（rustls）无 CORS 代理 + `aiClient.ts`** | 桌面端由 Rust 进程直接发起 HTTPS 请求，彻底消除浏览器 CORS 限制，保护本机密钥不暴露至第三方中转页；兼容所有 OpenAI-Compatible 协议（含 `/models` 与 `/chat/completions`） |
| **体检报告解析引擎** | **`pdfjs-dist`（离线本地 Worker）+ VLM/LLM 多模态** | 在本机离线提取 PDF 全页文本层并渲染前 4 页高清 PNG 图像，同时支持多模态视觉模型与纯文本大模型 |
| **标准 PDF 报告输出** | **1:1 HTML/CSS 17+4 模板 + WebView2 矢量打印隔离** | 复刻 `核保结论报告模版.pdf` 字段、白底黑灰表格与微软雅黑字体，输出文字清晰可选中的矢量 A4 PDF，零空白尾页 |

### 1.2 系统分层与解耦架构图

```mermaid
flowchart TD
    subgraph UI["表现层 src/components/"]
        CUI["客户端三幕视图：选品 / 问询 / 确认卡 / 结论 / 咨询单"]
        AUI["核保后台四栏：概览点阵 / 规则库与编辑器 / 产品管理 / 复核台与17+4报告"]
        MUI["模型接入抽屉：ProviderSwitchDrawer + ModelComboBox + SelectMenu"]
    end

    subgraph SVC["应用服务层 src/services/"]
        REPO["repository.ts：Tauri IPC 与 Web localStorage 双运行时适配"]
        AIC["aiClient.ts：多模型请求编排、思考块剥离、远端过滤去重、离线兜底"]
        PDF["pdfExamParser.ts：pdfjs-dist 离线文本提取与页面图像渲染"]
        PDF ~~~ AIC
    end

    subgraph CORE["确定性核心领域层 src/core/（零 AI 裁决参与）"]
        SM["stateMachine.ts：5~10 轮混合对话状态机与本地预抽槽"]
        DM["diseaseMentions.ts + diseaseVocabulary.ts：疾病识别、烟酒隔离与归类去重"]
        TXT["spokenText.ts + remoteFacts.ts：口语数字、更正与家人病史处理；大模型返回内容的白名单"]
        ENG["engine.ts + clauseEval.ts + dsl.ts + policyTerms.ts：疾病追问树优先 + 规则求值 + 条款汇总"]
        RISK["ruleAssociation.ts + riskAssessment.ts：规则与疾病的关联、覆盖判断、转人工原因、风险点"]
        RPT["caseAudit.ts + reportContract.ts + reportDocument.ts：问答摘要、案件记录、核保报告内容结构"]
        CODEC["excelCodec.ts + jsonRuleCodec.ts：规则热替换编解码"]
        TXT ~~~ DM ~~~ SM ~~~ CODEC
        ENG ~~~ RISK ~~~ RPT
    end

    subgraph RUST["Rust 原生底座 src-tauri/src/"]
        DB["db.rs：SQLite 8张表 DDL、老库自动迁移、幂等灌库、CRUD IPC"]
        PROXY["ai_proxy.rs：无 CORS HTTPS 代理（chat / list_models / ping）"]
    end

    SQLITE[("本机 SQLite 文件 underlens.db")]
    CLOUD["云端 OpenAI-Compatible 大模型网关（LLM / VLM）"]

    UI --> SVC
    UI --> CORE
    SVC --> CORE
    AIC --> PROXY
    REPO --> DB
    DB --> SQLITE
    PROXY --> CLOUD
```

### 1.3 核心架构红线：AI 能力与核保裁决 100% 物理隔离
- **AI 职责（仅限 `src/services/aiClient.ts`）**：将自然语言或体检报告图像/文本转为结构化 `Partial<CustomerFacts>` JSON 槽位；System Prompt 显式禁止大模型输出任何承保结论。
- **确定性引擎职责（锁定在 `src/core/`）**：所有 BMI 换算、血压分级、职业类别推断、疾病追问树遍历、891 条规则 DSL 求值、严格度聚合、条款清洗（拒保清条款/延期仅留月数）及未收录异常转人工判定，100% 由本地确定性函数计算，确保“同等要素在任何时间、任意模型下结论严格可复现、可审计”。

---

## 2. 工程目录结构与职责映射

```text
underlens/
├── data/                        # 脚本清洗产出的只读标准底盘资产
│   ├── rules_cleaned.json       # 677 条已解析 AST 的零冲突规则（UW-CC-001~668 + UW-DT-001~009）
│   ├── rules_cleaned.xlsx       # 对齐 10 列官方模板的可导入 Excel
│   ├── disease_trees.json       # 老师 13 种疾病的追问树、医学科普与核保资料清单
│   ├── disease_trees_extra.json # 项目组补充的 8 棵追问树
│   ├── medical_knowledge.json   # 医学知识库（42 种 + 13 种出处）
│   ├── rules_extra.json         # 项目组补充的 214 条规则与防癌险产品
│   ├── synonyms.json            # 159 条规范同义词字典、枚举映射与 20 字段 Schema
│   └── cleaning_audit.json      # 88 条机器可读脏数据清洗审计日志
├── scripts/
│   ├── clean_rules.py           # 原始课程 Excel 清洗与双源融合脚本（可重复执行）
│   ├── eval_extraction.ts       # 关键字段抽取评测（离线 / 大模型）
│   ├── eval_dialogue.ts         # 对话轮次评测
│   ├── build_test_pack.py       # 生成免安装网页版
│   └── build_fonts.py           # 思源黑体/宋体 GB2312 子集裁剪脚本
├── src/
│   ├── App.tsx                  # 顶层双端壳层、全局数据状态与模型抽屉挂载
│   ├── index.css                # 视觉令牌（--u / --rail-pad / --rail）、组件样式与 @media print 隔离
│   ├── core/                    # 纯 TypeScript 确定性核心领域层（含 18 套 Vitest 单测）
│   │   ├── types.ts             # 全系统领域模型与 IPC 契约类型
│   │   ├── seedData.ts          # 静态种子数据加载与官方体检报告真值基准
│   │   ├── dsl.ts               # 20 字段确定性 DSL 解析、序列化与自然语言预览
│   │   ├── normalizer.ts        # 病名/枚举归一、BMI/血压分级/职业类别补算、手机号脱敏
│   │   ├── diseaseVocabulary.ts # 疾病识别词表、烟酒隔离词、32种癌症归类、右束支拆出规则
│   │   ├── diseaseMentions.ts   # 长词占位识别、否定/家族史处理、远端合并过滤去重
│   │   ├── policyTerms.ts       # 结论与加费/除外/延期条款联动校验及汇总红线
│   │   ├── clauseEval.ts        # 单条条件求值与字段取值
│   │   ├── ruleAssociation.ts   # 规则针对哪些疾病、已成立 / 缺信息 / 已排除
│   │   ├── riskAssessment.ts    # 覆盖判断、转人工原因、风险点、值得追问的指标
│   │   ├── engine.ts            # 核保裁决引擎（追问树优先 + 规则匹配 + 同病种消解 + 科普装配）
│   │   ├── stateMachine.ts      # 混合对话状态机与本地确定性抽槽器
│   │   ├── spokenText.ts        # 中文数字、家人病史、客户更正
│   │   ├── remoteFacts.ts       # 大模型返回内容的字段白名单与取值范围
│   │   ├── examReport.ts        # 官方体检报告内容级指纹识别与通用 PDF 带标签数值抽取
│   │   ├── excelCodec.ts        # 10 列标准 Excel 模板编解码与防重复对账 reconcileImportedRules
│   │   ├── jsonRuleCodec.ts     # JSON 规则包热替换导入导出与逐条 DSL 校验
│   │   ├── factEntries.ts       # 核保要素的统一列示（报告、风险点、问答摘要共用）
│   │   ├── caseAudit.ts         # 问答摘要与审核补充信息，桌面端存取打包
│   │   ├── reportContract.ts    # 案件记录构造与要素拼接
│   │   ├── reportDocument.ts    # 核保报告内容结构与 HTML 归档
│   │   └── adminHelpers.ts      # 核保后台聚合统计、多维筛选与规则编号递增生成
│   ├── services/
│   │   ├── repository.ts        # Tauri IPC / Web localStorage 持久化仓库抽象
│   │   ├── aiClient.ts          # OpenAI-Compatible 客户端、/models 拉取、思考块剥离与回退兜底
│   │   └── pdfExamParser.ts     # pdfjs-dist 离线文本提取与前 4 页高清图渲染
│   └── components/              # 纯表现层（客户三幕、后台四栏、色盲检查图点阵引擎、纸面浮层）
├── src-tauri/
│   ├── tauri.conf.json          # Tauri 2 应用配置与 Windows NSIS 安装包配置
│   └── src/
│       ├── lib.rs               # 启动建库、应用目录初始化与 27 个 IPC 命令注册
│       ├── db.rs                # SQLite 8 表 DDL、无损自动迁移、幂等灌库与全部 DB 命令
│       └── ai_proxy.rs          # 无 CORS Reqwest HTTPS 代理（chat / list_models / ping）
└── docs/                        # 顶层真源文档体系（PROJECT_CHARTER / REQUIREMENT / DESIGN / PLAN / CHANGE_LOG）
```

---

## 3. 数据库设计与持久化方案（SQLite）

本地数据库文件持久化于 `%LOCALAPPDATA%\com.cufe.underlens\underlens.db`，启动时自动开启 `PRAGMA journal_mode = WAL` 与 `PRAGMA foreign_keys = ON`。

### 3.1 数据表 ER 关系图

```mermaid
erDiagram
    direction LR
    products {
        TEXT id PK
        TEXT code UK
        TEXT name
        TEXT product_type
        INTEGER enabled
    }
    rules {
        TEXT rule_code PK
        TEXT product_type
        INTEGER priority
        TEXT condition_expr
        TEXT conclusion
        INTEGER enabled
    }
    disease_trees {
        TEXT disease_id PK
        TEXT category
        TEXT name
        TEXT payload_json
    }
    sessions {
        TEXT id PK
        TEXT product_code
        TEXT status
        INTEGER turn_count
        TEXT facts_json
    }
    messages {
        TEXT id PK
        TEXT session_id FK
        TEXT role
        TEXT content
        TEXT created_at
    }
    underwriting_cases {
        INTEGER id PK
        TEXT case_no UK
        TEXT session_id
        TEXT auto_conclusion
        TEXT final_conclusion
        TEXT review_status
    }
    ai_providers {
        TEXT id PK
        TEXT name
        TEXT base_url
        TEXT api_key
        REAL temperature
        TEXT reasoning_effort
    }
    app_settings {
        TEXT key PK
        TEXT value
        TEXT updated_at
    }

    sessions ||--o{ messages : "包含多轮对话记录"
    sessions ||--o{ underwriting_cases : "生成留痕核保案件"
```

### 3.2 完整 SQLite 建表 DDL（与 `src-tauri/src/db.rs` 1:1 对齐）

```sql
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

-- 1. 产品目录表（内置 5 款原型产品，启动时补入 1 款防癌险）
CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    product_type TEXT NOT NULL,
    max_coverage TEXT NOT NULL DEFAULT '',
    age_min INTEGER NOT NULL DEFAULT 0,
    age_max INTEGER NOT NULL DEFAULT 65,
    occupation_max INTEGER NOT NULL DEFAULT 4,
    summary TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);

-- 2. 核保规则库表（首次启动灌入 677 条清洗规则，再补入 214 条项目组规则）
CREATE TABLE IF NOT EXISTS rules (
    rule_code TEXT PRIMARY KEY,
    source TEXT NOT NULL DEFAULT 'custom',
    source_excel_row INTEGER,
    rule_name TEXT NOT NULL,
    product_type TEXT NOT NULL,
    rule_type TEXT NOT NULL DEFAULT '核保规则',
    priority INTEGER NOT NULL DEFAULT 10,
    condition_expr TEXT NOT NULL,
    and_clauses_json TEXT NOT NULL DEFAULT '[]',
    or_clauses_json TEXT NOT NULL DEFAULT '[]',
    conclusion TEXT NOT NULL,
    extra_rate REAL,
    exclusion_parts TEXT NOT NULL DEFAULT '',
    defer_months INTEGER,
    description TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rules_prod_enabled ON rules(product_type, enabled, priority);

-- 3. 13 种疾病精细决策树与科普知识库表
CREATE TABLE IF NOT EXISTS disease_trees (
    disease_id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    name TEXT NOT NULL,
    english_name TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 4. 预核保会话主表（保存结构化要素与状态机快照）
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    product_code TEXT NOT NULL,
    product_name TEXT NOT NULL,
    product_type TEXT NOT NULL,
    customer_name TEXT NOT NULL DEFAULT '匿名客户',
    customer_phone TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'collecting',
    turn_count INTEGER NOT NULL DEFAULT 0,
    facts_json TEXT NOT NULL DEFAULT '{}',
    state_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 5. 会话消息留痕表（外键级联删除，供核保后台审计回放）
CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    meta_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);

-- 6. 核保结论台账与人工复核表（1:1 支撑 17+4 标准报告与审计追溯）
CREATE TABLE IF NOT EXISTS underwriting_cases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_no TEXT UNIQUE NOT NULL,
    session_id TEXT NOT NULL,
    task_id TEXT NOT NULL,
    customer_name TEXT NOT NULL,
    customer_phone_masked TEXT NOT NULL,
    product_name TEXT NOT NULL,
    product_code TEXT NOT NULL,
    product_type TEXT NOT NULL,
    auto_conclusion TEXT NOT NULL,
    final_conclusion TEXT NOT NULL,
    facts_summary TEXT NOT NULL,
    facts_json TEXT NOT NULL,
    exclusion_parts TEXT NOT NULL DEFAULT '-',
    extra_rate_info TEXT NOT NULL DEFAULT '-',
    defer_months_info TEXT NOT NULL DEFAULT '-',
    transfer_to_human INTEGER NOT NULL DEFAULT 0,
    work_order_no TEXT NOT NULL DEFAULT '-',
    matched_rule_codes TEXT NOT NULL DEFAULT '-',
    matched_rules_json TEXT NOT NULL DEFAULT '[]',
    unmatched_anomalies_json TEXT NOT NULL DEFAULT '[]',
    disclaimer TEXT NOT NULL,
    review_status TEXT NOT NULL DEFAULT '待复核',
    reviewer_name TEXT NOT NULL DEFAULT '',
    review_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- 7. 类 CC-Switch 多模型 Provider Profile 表（密钥仅存本机）
CREATE TABLE IF NOT EXISTS ai_providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    vendor TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_key TEXT NOT NULL DEFAULT '',
    chat_model TEXT NOT NULL,
    vision_model TEXT NOT NULL DEFAULT '',
    temperature REAL,
    reasoning_effort TEXT NOT NULL DEFAULT '',
    timeout_secs INTEGER NOT NULL DEFAULT 45,
    extra_headers_json TEXT NOT NULL DEFAULT '{}',
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);

-- 8. 全局设置键值对表（离线兜底开关、当前激活对话/视觉 Profile ID、默认销售名片）
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
```

### 3.3 幂等灌库与历史数据库无损迁移
- **编译期内嵌种子**：Rust 通过 `include_str!("../../data/rules_cleaned.json")` 与 `include_str!("../../data/disease_trees.json")` 将清洗基线直接编译进可执行文件，无需额外随包分发外部数据目录，首次启动时按表行数幂等初始化。
- **Schema 自动迁移**：`migrate_ai_providers_schema` 通过 `PRAGMA table_info(ai_providers)` 检查旧库中 `temperature` 的 `NOT NULL` 约束及 `reasoning_effort` 列缺失情况，在事务内执行建新表 → 全量拷数 → 删旧重命名，确保已存有用户 API Key 的老数据库零数据丢失平滑升级。

---

## 4. 前后端 IPC 契约与多模型代理设计

### 4.1 Tauri IPC 命令全景（共 27 个命令，注册于 `src-tauri/src/lib.rs`）

| 模块 | 命令名称 | 输入 / 输出概要 |
| :--- | :--- | :--- |
| **启动引导** | `db_bootstrap` | 无参 → 一次性返回全量 `products / rules / diseaseTrees / providers / settings / cases` |
| **产品目录** | `list_products`、`upsert_product`、`delete_product` | 产品列表查询、新增/更新、按 ID 删除 |
| **规则库热管理** | `list_rules`、`upsert_rule`、`toggle_rule`、`delete_rule`、`replace_all_rules`、`import_rules_merge`、`reset_rules_to_seed` | 规则增删改查、启停开关、原子事务整库热替换、增量合并导入、重置 677 条清洗基线 |
| **会话与审计** | `list_sessions`、`upsert_session`、`list_messages`、`append_message` | 预核保会话状态快照保存、按会话 ID 读取与追加消息留痕 |
| **核保台账** | `list_cases`、`create_case`、`update_case_review`、`delete_case` | 核保案件落库、人工复核状态/最终结论/三项条款/工单号/批注原子更新（保留 `auto_conclusion` 不变） |
| **模型与全局设置** | `list_providers`、`upsert_provider`、`delete_provider`、`get_settings`、`save_settings` | 多网关配置持久化、激活角色与离线兜底开关保存 |
| **无 CORS AI 代理** | `ai_chat_completion`、`ai_list_models`、`ai_ping_provider` | POST `/chat/completions` 透传、GET `/models` 拉取并去重排序模型目录、兼容思考模型的连通性测速 |

### 4.2 OpenAI-Compatible 代理与思考模型兼容机制
1. **URL 自动规范化**：自动剥离用户输入末尾冗余 `/`、`/chat/completions` 或 `/models` 后再拼接目标路径，确保用户无论填 `https://api.xxx.com/v1` 还是完整路径都能同时正常调用 `/models` 与 `/chat/completions`。
2. **鉴权头防呆**：`normalize_bearer_token` 自动清理首尾空白、误粘贴的引号及重复 `Bearer ` 前缀，杜绝 `Authorization: Bearer Bearer ...` 引发 HTTP 401。
3. **动态参数构建（`buildChatCompletionPayload`）**：
   - `temperature` 为 `null`（留空）时不写入请求体，避免 OpenAI `o1/o3/o4-mini/gpt-5` 或开启思考的 Claude 报 HTTP 400；填值时对话抽槽与体检报告解析统一透传。
   - `reasoning_effort` 为空时不发送，默认跟随模型行为；显式选择时透传标准字段 `none | minimal | low | medium | high`。
   - Ping 测速不再硬编码 `temperature: 0` 或 `max_tokens: 4`，发送极简 `Reply with OK` 以兼容全部常规与推理模型。
4. **思考过程剥离**：`stripThinkBlocks` 在 JSON 解析前剥离 `<think>...</think>` 区块，防止模型推理草稿中的 `{}` 干扰 JSON 提取；同时兼容 `choices[0].message.content` 为字符串或富文本片段数组两种返回结构。

### 4.3 体检报告多模态解析管线
1. **离线前端解包（`pdfExamParser.ts`）**：使用随应用离线打包的 `pdfjs-dist` Worker（`pdf.worker.min.mjs`），在本地提取 PDF 全页文本层（兼顾康熙部首字符兼容），并将前 4 页按高清分辨率渲染为 Base64 PNG 图像。
2. **双模自适应**：当用户配置了视觉模型（`visionModel`）且存在渲染图像时，组装 OpenAI 多模态 `image_url` + 文本层辅助参考（前 4000 字）发送至 VLM；仅配置纯文本模型时自动发送文本层（前 8000 字）。
3. **安全兜底与防误套（`examReport.ts`）**：仅在未配置 Key 或远端失败且开启离线兜底、并且文本内容与官方爱康国宾样本指纹（机构 + 5 项量化数值 + 3 项阳性结论）全部吻合时，才回落官方预置真值；其他报告读取带明确标签的数值与汇总页「【1】【2】…」编号列出的异常结论，并提示对照核对；健康建议段落里顺带提到的病名不采用。

---

## 5. 确定性核心引擎与关键算法设计

### 5.1 20 字段确定性 DSL 文法与复合求值（`dsl.ts`）
经对 683 条原始规则全量解析，确定性 DSL 文法 100% 收敛如下：
- **逻辑组合**：纯 AND（`A 且 B`）、纯 OR（`A 或 B`）、复合括号形态（`A 且 B 且 (C 或 D)`），对应无代码编辑器的 AND 条件组与 OR 条件组。
- **4 类运算符**：`大于等于`、`小于等于`、`患有`、`等于`。
- **精确 20 个标准条件字段**：
  - 投保基础（5）：`年龄`、`职业类别`、`BMI`、`爱好`、`伤残等级`
  - 孕产相关（2）：`是否怀孕`、`孕期并发症`
  - 通用病史与状态（6）：`疾病`、`病情等级`、`病情程度`、`是否服药`、`是否有并发症`、`确诊年数`
  - 专项医学指标（7）：`收缩压`、`舒张压`、`TI-RADS分级`、`结节最大径`、`空腹血糖`、`乙肝状态`、`肝功能正常`

### 5.2 混合对话状态机（`stateMachine.ts`）
状态机在 `collecting_base` → `drilling_disease` → `ready_to_confirm` → `completed` 四阶段间流转（`maxTurns = 9`，到达上限后不再提问，并列出没问到的内容）：
1. **基础槽位补全**：每轮同时融合本地确定性抽取（零延迟底盘）与云端 LLM 抽槽结果，自动补算 BMI、高血压临床分级（中国高血压防治指南 1/2/3 级）与 1–6 类职业等级；已填槽位不重复追问；客户没答全时，只要比上一次少缺就继续问剩下的，连续两次没有进展才收口。
2. **精准分级归属消歧**：通过 `resolveGradeOwner` 逐处判断文本中的「N 级」归属紧邻病名（防止“高血压 2 级，甲状腺结节 TI-RADS 4 级”串位），抽取结节最大径时显式排除 `mmHg` 血压单位避免误读。
3. **疾病追问树推进**：命中 6 种多级树疾病时沿树节点推送标准选项胶囊，支持支气管扩张「按照现症处理」的 `redirect_to_answer` 跳转；其余疾病由 `fieldsWorthAsking` 找出“补充后可能命中、且会让结论变严”的规则所缺的指标来问；已有定论的不问。

### 5.3 双源核保裁决引擎流水线（`engine.ts` + `policyTerms.ts`）

```mermaid
flowchart LR
    S1["1. normalizeCustomerFacts：同义归一、轻至中度转轻度、自动算BMI与血压分级"] --> S2["2. 疾病追问树优先评估（老师 13 种 + 补充 8 种）：走完路径直接产出分险种结论并记入覆盖集"]
    S2 --> S3["3. 规则按 priority 升序匹配：每条命中规则记下实际关联的疾病；已由追问树裁决的单病兜底规则跳过"]
    S3 --> S3b["3b. 同病种具体规则优先：命中带细分指标的规则时，仅凭病名的笼统规则被取代并留痕"]
    S3b --> S4["4. 风险核对 assessRisks：逐个疾病与异常指标判断是否已覆盖、缺不缺信息、为什么转人工（见 §9.1）"]
    S4 --> S5["5. 严格度聚合与条款清洗：标准体 < 加费 < 除外 < 转人工 < 延期 < 拒保"]
    S5 --> S6["6. 科普与资料清单装配：医学知识库 + 追问树自带资料 + 强制免责声明"]
```

- **条款清洗红线（`summarizeMatchedTerms`）**：
  - 最终结论为 `拒保`：加费、除外、延期统一清为 `-`；
  - 最终结论为 `延期承保`：仅汇总最大延期月数，加费与除外清为 `-`；
  - 最终结论为 `加费承保` / `除外责任` / `转人工`：保留适用条款供展示与复核参考；所有命中规则明细始终完整留痕。
- **人工改判一致性（`policyTerms.ts`）**：核保员在后台仅「人工调整」可修改最终结论并受条款必填/数值范围约束；改选「已确认」或「退回待复核」时自动按 `matchedRules` 重新还原系统原判与原判条款。

### 5.4 疾病识别与远端合并安全防线（`diseaseMentions.ts`）
- **长词占位与防嵌套**：候选词按长度降序匹配并占位，防止「不完全左束支传导阻滞」拆出「束支传导阻滞」误拒、「非酒精性脂肪肝」误判为「酒精性脂肪肝」；将「右束支传导阻滞 / 不完全性右束支传导阻滞 / 完全性右束支传导阻滞」显式占位拆出，不连坐多束支拒保（v1.3 之前转人工，v1.3 起有单独的规则）。
- **上下文与否定防护**：屏蔽「喘气胸闷」「远视力」「物流产品」「宫颈癌筛查」「肿瘤科医生」等伪命中；支持前置/并列/后置否定及「X 家族史」分离。
- **远端结果清洗去重（`mergeExtractedDiseases`）**：`isLifestyleDiseaseTerm` 严格拦截远端模型误塞进 `diseases` 的「吸烟/抽烟/饮酒/喝酒/吸烟史/酒精摄入」（绝不误伤「酒精性脂肪肝」「烟雾病」），并把远端返回的部位癌症（如「肺癌」）与本地归类（「除甲癌外的恶性肿瘤」）合并去重；若规则库存在具体病名规则则优先保留具体病名。

### 5.5 规则热替换防重复对账与 17+4 打印隔离
- **Excel 10 列无损对账（`excelCodec.ts`）**：导入无编号的 10 列模板时，`reconcileImportedRules` 依次按 `(险种, 条件表达式, 结论)` → `(险种, 条件表达式)` → `(险种, 规则名称)` 对账复用既有 `ruleCode` 与启停态，新规则按最大 `UW-CC-xxx` 顺延编号，彻底消除导出再导回造成的规则翻倍与加费累加。
- **矢量 A4 打印隔离（`index.css`）**：打印态使用 CSS 选择器 `body:has(.print-report-sheet) *:not(:has(.print-report-sheet), .print-report-sheet, .print-report-sheet *) { display: none !important; }` 与祖先 `display: contents`，使浏览器/WebView2 仅排版 `.print-report-sheet` 本身，解决弹窗遮罩截断与多出空白尾页问题；17+4 报告固定微软雅黑排版，与主界面字体严格隔离。

---

## 6. 视觉系统与交互架构设计（M3.5）

- **视觉意象**：以体检「色盲检查图（Ishihara Plate）」为核心隐喻，通过 [plateEngine.ts](../src/components/plate/plateEngine.ts) 在 Canvas 内执行密排圆点物理布局与过渡动画（支持系统 `prefers-reduced-motion` 自动降级）；每款产品各藏一字，六种结论各有一字一色，后台概览以 一颗圆点代表一条启用规则、可交互的方式呈现真实规则分布。
- **空间与缩放体系**：全站字号与间距挂钩响应令牌 `--u: clamp(1px, min(0.72px + 0.0203vw, 0.62px + 0.0432vh), 1.24px)`；后台侧栏独立使用 `--rail-pad: calc(28 * var(--u))` 与 `--rail: calc(208 * var(--u))`，确保 1024×700、1380×880、1920×1080 与 2K 全屏下顶栏双端切换与主区标题、模型入口与主区右缘误差均为 0.0px。
- **全自研纸面浮层与无边框自绘顶栏**：桌面端启用无边框带阴影窗口（`decorations: false`、`shadow: true`），将窗口拖拽区与最小化/最大化还原/关闭按钮（`WindowControls`）融合进既有顶栏，消除原生白色标题栏割裂感；抽屉（`Drawer`）、居中确认纸卡（`ConfirmDialog`）、纸面下拉（`SelectMenu`）、可搜索模型组合框（`ModelComboBox`）与整屏打印预览（`PaperDesk`）统一通过 `createPortal` 挂载至 `document.body`，并在捕获阶段分层拦截 `Escape` 键，全站 0 处原生 `window.confirm` 与原生 `<select>`。
- **离线字体子集**：通过 [build_fonts.py](../scripts/build_fonts.py) 裁剪思源黑体与思源宋体 GB2312 全量汉字子集（WOFF2，合计约 4.3 MB，SIL OFL 1.1 协议随包分发）。

---

## 7. 数据清洗与测试验证报告

### 7.1 规则库清洗融合统计（88 条审计留痕）
- 输入：原始 `rule_export_规则清单.xlsx`（683 条）+ `作业材料.xlsx`（13 种疾病精细树）
- 输出：677 条零冲突规则（去重 15 条 + 缺口补齐 9 条）、13 棵疾病树、158 条同义词映射、0 条未解析 DSL 子句、0 组同险种重复条件冲突、0 条残留英文 slug 或 `disease_` 前缀。

### 7.2 自动化测试矩阵（v0.1.0 共 75 项全绿；v1.2.0 共 211 项全绿：前端 205 + Rust 6，见 §9.6）

| 测试套件 | 用例数 | 覆盖范围 | 结果 |
| :--- | :---: | :--- | :---: |
| `src/core/__tests__/core.test.ts` | 13 | 677 条全量 DSL 解析、R25/下肢静脉曲张/R676–678 脏数据回归、血压单位/分级串位防误读、4 条黄金剧本 | 13 / 13 通过 |
| `src/core/__tests__/admin.test.ts` | 4 | JSON 规则包热替换校验、非法 DSL 拦截、后台统计聚合与筛选 | 4 / 4 通过 |
| `src/core/__tests__/excelImport.test.ts` | 5 | 10 列 Excel 模板导出再导回防重复对账、官方 3 条样例更新、增量与整库覆盖 | 5 / 5 通过 |
| `src/core/__tests__/examReport.test.ts` | 9 | 官方样本内容指纹校验、他人报告不串用、康熙部首与带标签数值安全读取 | 9 / 9 通过 |
| `src/core/__tests__/policyTerms.test.ts` | 7 | 人工改判三项条款联动校验、自动拒保/延期清空不适用条款、历史明细可追溯 | 7 / 7 通过 |
| `src/core/__tests__/offlineDiseaseExtraction.test.ts` | 21 | 规则库 268 种疾病肯定/否定全覆盖、嵌套病名占位、32 种癌症归类、右束支拆出转人工、家族史与误记防护 | 21 / 21 通过 |
| `src/core/__tests__/aiClient.test.ts` | 11 | 远端烟酒过滤、同义/癌症去重、`<think>` 块剥离、温度留空与 `reasoning_effort` 透传、`/models` 解析、防重复 `Bearer`、图 1/图 3 真机实测同款回归 | 11 / 11 通过 |
| `src-tauri` Rust `cargo test --lib` | 5 | 人工复核 SQLite 持久化与原判保护、老库无损自动迁移（`NULL` 温度与 `reasoning_effort`）、`/models` 与 `/chat/completions` URL 规范化及去重、防重复 `Bearer` | 5 / 5 通过 |

### 7.3 实机与端到端验证证据
- **真 API Key 桌面端实机联调（2026-12-14，关闭离线兜底）**：接入真实 OpenAI 兼容网关（`deepseek/deepseek-v4.1-flash`），完成 `/models` 拉取（115 个模型）、连通性测试、真实上传官方 `体检报告.pdf`（精准命中 `UW-CC-007 +15%` 与 `UW-CC-010 除外脂肪肝及其并发症`，未收录异常仅留 `胰腺回声增强` 与 `QRS 时限增宽`）、高血压二级 + TI-RADS 4a + 烟酒隔离抽槽及意外险怀孕（精准命中 `UW-CC-024 除外妊娠期并发症` 且不误转人工）全部实机通过。
- **多分辨率与打印走查**：Chrome 下完成 57 项端到端走查及 `1024×700 / 1380×880 / 1920×1080 / 2560×1370` 四档分辨率截图复测，控制台 0 error / 0 pageerror，后台顶栏对齐误差 ≤ 0.02px，1024px 规则库 0 溢出，咨询单完整分页、17+4 核保报告单页无空白尾页。
- **千问实机回归（2026-12-14，v1.1）**：浏览器版接入阿里云百炼（文字 `qwen3.8-flash`、看报告 `qwen3.8-max`、语音 `qwen3-asr-flash`），重跑上述三个核心场景，结论与 DeepSeek 实测完全一致；语音输入用电脑合成的语音测试，约 1.5 秒出字、口语信息全部抽准（未用真人麦克风测试）。详见 §8.7。
- **打包构建验证**：通过 `npm run typecheck`、`npm run build`、`cargo check` 与 `npm run tauri:build` 全量构建；已产出 Windows NSIS 独立安装包 `src-tauri/target/release/bundle/nsis/UnderLens_0.1.0_x64-setup.exe`（8.67 MiB，含内嵌静态 SQLite、离线字体与 PDF 解析 Worker，零外部依赖）及独立可执行程序 `src-tauri/target/release/underlens.exe`（19.37 MiB），并已通过无边框融合顶栏实机验收。Android `.apk` 打包当前暂待（已保留 Tauri 2 `mobile_entry_point` 入口宏供后续按需拓展）。

---

## 8. v1.1 接棒升级设计

> 原则不变：AI 只负责听、看、抽取，核保结论 100% 由本地规则引擎给出。为避免在未安装 Rust 的环境里改动后端，v1.1 的新数据尽量复用现有接口与通用设置表；唯一的 Rust 改动是启动时补入新增追问树（§8.2）。

### 8.1 新增文件与职责

| 文件 | 职责 |
| :--- | :--- |
| `data/medical_knowledge.json` | 医学知识库：42 种疾病的科普、核保关注点、资料清单、缺资料影响与出处（另 13 条只为追问树疾病补出处） |
| `scripts/verify_knowledge_links.py` | 逐条核对出处链接能打开、且网页标题就是这一篇（PubMed 用官方接口核对编号）；对不上的列出来等人处理，不自动替换。只核对链接，不判断医学内容 |
| `data/disease_trees_extra.json` + `scripts/build_extra_trees.py` | 8 棵高频病追问树；正文与资料清单直接取自知识库，避免两处各写一份 |
| `data/rules_extra.json` + `src/core/projectSeed.ts` | 16 条项目组补充规则（`UW-PX-*`）与防癌险产品「康宁防癌保」，及启动补种计划 |
| `src/core/ruleChangeLog.ts` + `components/admin/RuleChangeLogDrawer.tsx` | 规则修改记录：逐字段比对、批量变更统计、规则库版本号 |
| `src/core/customerExplain.ts` | 把核保结论翻译成大白话与下一步建议；内部规则名转客户可读标题 |
| `src/services/voice.ts` | 录音并重采样为 16kHz 单声道 WAV、系统语音朗读 |

### 8.2 数据补种与持久化

```mermaid
flowchart LR
    A["启动 bootstrap"] --> B{"设置 project_seed_version<br/>是否为当前版本？"}
    B -- 是 --> Z["直接进入界面"]
    B -- 否 --> C["第一次：补入全部 UW-PX 规则<br/>升级：补入新版本才有的规则，并更新没人改过的旧版规则<br/>（复用 import_rules_merge、upsert_rule）"]
    C --> D["第一次：补入防癌险产品<br/>（复用 upsert_product）"]
    D --> E["写入版本号与一条规则修改记录<br/>（复用 save_settings）"]
    E --> Z
```

- **不覆盖人工改动**：核保师删除或修改过的补充规则不会被补回或覆盖。`rules_extra.json` 的 `superseded` 保存历次旧文本，升级时库里的规则与旧文本完全一致才更新；「恢复初始规则库」会把老师的规则和项目组规则一并恢复。
- **追问树**：浏览器版在 `seedData.ts` 中合并两份追问树；桌面版在 `db.rs` 新增 `seed_extra_diseases`，每次启动以 `INSERT OR IGNORE` 补入库里没有的追问树（老数据库也能拿到）。
- **规则修改记录**：存入通用设置表的 `rule_change_log` 键（JSON 数组，最新在前，上限 300 条），`App.tsx` 在新建 / 修改 / 启停 / 删除 / 导入 / 整库替换 / 重置的处理函数里统一写入，桌面版无需新表。
- 新增设置键：`project_seed_version`、`rule_change_log`、`elder_mode`、`asr_model`、`voice_consent`。

### 8.3 裁决引擎增强（`engine.ts`）

在原流水线第 3 步之后新增 **3b · 同病种冲突消解**（`supersedeGenericRules`）：
1. 同一疾病既命中具体规则（AND 组含「疾病 患有 X」且还有其他条件）又命中笼统规则（只有「疾病 患有 X」）时，移除笼统规则并在具体规则的 `overriddenRules` 留痕；
2. 同一疾病命中多条加费规则时只保留比例最高的一条（避免 160/100 同时命中按数值与按分级两条规则而加费 40%）；
3. 不同疾病之间仍按严格度取最严，加费照常累加。

`overriddenRules` 经 `reportContract.formatHitEvidence` 统一写入结论页、复核页与 17+4 报告“命中要素”列。v1.2 起客户咨询单不再显示规则编号与命中要素。

### 8.4 对话状态机增强（`stateMachine.ts`）

| 能力 | 设计 |
| :--- | :--- |
| 是/否待答槽位 | 单独追问「是否服药 / 是否有并发症 / 肝功能正常」时记下 `pendingYesNoSlot`，客户只回“否”“没有”或点快捷按钮时由 `bindPendingYesNoAnswer` 落位 |
| 通用追问模板 | 没有专属追问树、当前险种也没有细分规则的疾病，统一追问一次“确诊多久 / 是否还在治疗或服药 / 复查是否正常”，写入 `diagnosisYears`、`onMedication`、`recentCheckNormal` |
| 职业大白话 | 问职业时不出现“职业类别”，只差职业时给出 6 个常见职业按钮；“退休、在家带孩子、个体经营”等说法可换算类别 |
| 口语解析 | “一米六 / 一米七五”、“体重 130 斤”（修复原先被当成 130 公斤的缺陷）、“血压 155、95”、“最大结节 8 毫米”（不再误记为新病名） |

### 8.5 模型调用（`aiClient.ts`）

| 能力 | 设计 |
| :--- | :--- |
| 看图验通 | `pingVisionProvider` 发送一张写着 742 的 120×56 小图，读出数字才算看图正常 |
| 病名防线 | `keepDiseasesBackedByReport` 只保留能在报告阳性结论原文中找到依据的病名，其余忽略并提示；提示词去掉了会被照抄的示例病名 |
| 语音识别 | `transcribeAudioWithProvider` 走与对话相同的 `/chat/completions`：`input_audio.data` 为 `data:audio/wav;base64,...`，系统消息放病名等专业词作为识别上下文，`asr_options.enable_itn` 把中文数字转成阿拉伯数字；桌面端沿用现有 Rust 代理，无需新增命令 |

### 8.6 界面与交互

- **结论页**：第一屏依次为结论大字 → 一句话“对你意味着什么” → 只列适用的条款 → 需要人工确认的原因 → 下一步 → 操作按钮（含「读给我听」）；规则编号等内部信息收进可展开的“核保依据”。下滑时顶栏立即垫上海报底色，修复文字与导航重叠。
- **大字模式**：`:root[data-elder]` 放大 `--u` 约 1.25 倍、加深 `--ink-2 / --ink-3`，问询页隐藏点阵图并把确认卡片上移；`@media print` 中强制 `--u: 1px`，打印报告不受影响。
- **问询页**：点阵图缩小为 0.56 倍并上移，确认卡片起始位置由 38vh 上移至 33vh；输入框旁新增空心麦克风按钮，录音时变为警示色并呼吸提示。

### 8.7 国产模型选型实测（阿里云百炼）

同一张故意做成歪斜、发暗、模糊的体检报告照片（正确值：身高 180.5、体重 94.5、BMI 29、血压 133/81、5 项异常）：

| 模型 | 身高/体重/BMI | 血压 | 5 项异常 | 凭空加病 | 用时 |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `qwen3.8-flash` | 错（160.5 / 64.5 / 25） | 错（123/81） | 全对 | 无 | 3 秒 |
| `qwen3-vl-plus` | 全对 | 略偏（135/85） | 全对 | 加了高血压、甲状腺结节 | 6 秒 |
| `qwen3.5-ocr` | 全对 | 错（123/85） | 胰腺误认为肝脏 | 无 | 2 秒 |
| `qwen4-max` | 全对 | 略偏（131/81） | 全对 | 无 | 4 秒 |
| **`qwen3.8-max`（选用）** | **全对** | **全对** | **全对** | **无** | 6 秒 |

- 样本量说明：上表是**一张模糊照片、每个模型各跑一次**的结果，只能作选型参考，不能当作准确率。清晰版报告只测了 `qwen3.8-flash`，全部正确。
- `qwen3.8-flash` 默认开启思考模式，长提问时连接会超时（浏览器报 `Failed to fetch`），需在设置中把「思考强度」设为“关闭”。
- 语音：百炼 OpenAI 兼容方式只支持 `qwen3-asr-flash`（`qwen-audio-3.0-asr-flash` 等需走 DashScope 原生接口，本项目不采用）。

### 8.8 内容来源与核对方法（2026-12-15）

| 内容 | 怎么来的 | 核对到什么程度 |
| :--- | :--- | :--- |
| 42 篇科普正文 | 项目组用通俗语言编写 | 逐条对照默沙东、世卫组织、妙佑医疗国际的正文页，27 篇据此改写（如窦性心动过缓标准补充国内 2020 年共识的 50 次/分、BMI 改用国内 24 / 28 标准） |
| 13 种老师追问树的疾病定义与结论 | 老师《作业材料.xlsx》 | 沿用原文。出处名称原为组内填写，核对后全部改为能查到的文献；其中 4 个原名称查不到，已替换 |
| 国内指南与共识 | 公开题录 | 核对名称、发布单位、刊期；没有逐条对照全文 |
| 8 棵补充追问树 | 项目组编写 | 痛风每年 2 次、血尿酸 540、胆囊息肉 1 厘米、肺结节稳定 2 年、BI-RADS 分级有公开依据；结石 1 厘米、术后 3 个月、甲亢稳定 6 个月等为模拟口径 |
| v1.1 的 16 条补充规则（v1.3 的 198 条见 §10.7） | 项目组编写 | 血压分级、乙肝与丙肝的肝癌风险、萎缩性胃炎的癌变风险有公开依据；加费比例、除外、延期、拒保均为模拟口径 |

核对中改正的规则：`UW-PX-108` 原把慢阻肺列入防癌险标准体，而默沙东指出吸烟的慢阻肺患者肺癌风险更高，现移出该规则（v1.3 起另有除外肺癌的规则）。

### 8.9 免安装测试包（给组员测试用）

- `scripts/build_test_pack.py` 把 `dist/` 与 `scripts/testpack/` 打成 `核镜测试包.zip`（放在仓库外面）。解压后双击 `双击启动.bat`，由 Windows 自带的 PowerShell 在 `127.0.0.1:14200` 提供网页，不需要安装 Node、Python 或 Rust。
- **密钥**：只写在测试者本机的 `在这里粘贴密钥.txt`，启动程序通过 `/local-config.json` 交给页面，`src/services/localConfig.ts` 自动套用百炼的对话、看报告、语音三个模型。压缩包里永远是空白模板，构建时若发现疑似密钥直接报错停止。
- **防止密钥被别的网页读走**：只监听本机地址，校验 Host 必须是 `127.0.0.1:端口`，拒绝跨站请求，路径不能跳出网页目录。
- 生成顺序：`npm run build` → `python scripts/testpack/make_plan.py`（测试方案表）→ 用 Excel 打开保存一次（让统计公式带上数值）→ `python scripts/build_test_pack.py`。老师的体检报告样本需自行放入 `scripts/testpack/materials/`，不进仓库。

### 8.10 v1.1 测试矩阵（当时前端 132 项；现状见 §9.6）

| 新增测试套件 | 用例数 | 覆盖范围 |
| :--- | :---: | :--- |
| `phase1Fixes.test.ts` | 10 | 同病种具体规则优先、笼统规则兜底、“最大结节”误识别、是/否待答槽位、高血压服药转人工 |
| `visionGuards.test.ts` | 3 | 报告病名防线：拦截无依据病名、保留原文病名、无原文时不拦截 |
| `medicalKnowledge.test.ts` | 7 | 知识库字段完整、科普出处都是正文页、出处不重名、查不到的指南名称不再出现、病名可对上规则库、痛风科普、追问树出处补充 |
| `followUpTrees.test.ts` | 12 | 8 棵追问树所有路径完整、痛风与肺结节结论、通用追问模板、职业按钮换算、语音口语解析、离线识别中文数字分级与怀孕 |
| `stepByStep.test.ts` | 4 | 客户一句一句回答时持续追问、收口时说清还缺什么、信息不全不说“没有附加条件”、日常说法不误判职业 |
| `localConfig.test.ts` | 3 | 测试包本机配置的格式校验、首次套用、换密钥与不重复写入 |
| `rulesExtra.test.ts` | 17 | 补充规则解析与编号、高血压各档、同病种加费取最高、不同疾病累加、防癌险、慢阻肺转人工、补种与升级不覆盖人工改动、修改记录 |
| `customerExplain.test.ts` | 6 | 各结论的大白话、加费 + 除外组合、拒保与延期措辞、去掉“建议转人工”套话、内部规则名转换 |

原有 7 个套件中，仅 `offlineDiseaseExtraction.test.ts` 的“气胸”用例因新增通用追问多一轮而调整了断言（延期结论断言不变）。本机未安装 Rust，`cargo check` / `cargo test --lib` 未执行；v1.1 的 Rust 改动仅 `db.rs` 中约 25 行的 `seed_extra_diseases`，写法与原有 `seed_diseases_if_empty` 一致，需在装有 Rust 的电脑上补跑。

---

## 9. v1.2 针对性优化设计（2026-12-16）

### 9.1 规则覆盖判断与转人工（修复“加费 20% 又说没覆盖”）

**原来的错误**：老师规则库里寿险、意外险的高血压规则写作「收缩压≥160 或 舒张压≥100」，没有「疾病」条件。引擎只从命中规则的「疾病」字段收集已覆盖疾病，于是规则命中、加费 20% 之后，仍认为「高血压」没有规则覆盖，再提示转人工。

**现在的做法**

```mermaid
flowchart TD
    A["命中的规则"] --> B{"写明了疾病？"}
    B -- 是 --> C["以真正成立的疾病条件为准"]
    B -- "否，只写指标" --> D["按指标归到疾病：收缩压/舒张压→高血压，空腹血糖→糖尿病，TI-RADS→甲状腺结节……"]
    C --> E["relatedDiseases：这条规则实际覆盖了哪些疾病"]
    D --> E
    E --> F["assessRisks：逐个疾病核对"]
    F -- 已覆盖 --> G["写入风险点，不再提示未覆盖"]
    F -- 没有解决 --> H["逐条写明属于哪一种原因：<br/>missing_info 缺少信息<br/>not_covered 有规则但不在自动档位<br/>unlisted 规则库未收录<br/>unexplained_indicator 指标异常但未告知疾病<br/>rule_requires 规则本身要求人工"]
```

- `ruleAssociation.ts`：`diseasesTargetedByRule` 给出规则针对的疾病；`diseasesHitByRule` 给出实际命中的疾病；`assessRule` 用已知信息把规则判为「成立 / 缺信息 / 已排除」。结节最大径、服药、并发症等多种病共用的字段，不单独指向某一种病。
- `riskAssessment.ts`：只做核对与说明，不产生新的承保结论。
- **标准体与转人工不同时出现**：还有需要人工判断的事项时，结论为「转人工」；已命中加费、除外等规则的，保留该结论并同时标记转人工。
- **暂定结论**：只凭病名命中笼统规则、且还缺分级等信息时（如甲状腺结节没说大小），保留规则结论，同时说明缺什么、补充后可能变化。
- **同一疾病命中结论不同的多条规则**：按最严格的处理，并在风险点写明。
- 规则库数据没有为此改动；核保师新增只写指标的规则同样适用。

### 9.2 案件审核信息与报告

- 对话每一轮结束时，用 `diffFacts` 比较前后要素，把变化存进消息的 `meta.factChanges`；出结论时 `buildQaSummary` 据此整理问答摘要，所以摘要只包含真实采集到的内容。
- `UnderwritingCaseRecord.audit` 保存问答摘要、风险点、缺失项目与转人工原因。桌面版案件表没有单独的列，存取时打包进不限结构的 `facts_json`（`packAudit` / `unpackAudit`），不改表结构、不改 Rust。2026-12-16 之前的旧案件没有这部分，报告仍按原模板输出。
- `reportDocument.ts` 定义报告内容结构，网页预览与 HTML 归档共用，避免两处各写一份。
- 打印：行内不分页、表头每页重复、4 行以内的小节整体不跨页、长表可在行间分页。

### 9.3 口语、更正与大模型返回内容

| 能力 | 设计 |
| :--- | :--- |
| 中文数字 | `normalizeSpokenText` 把“一百六十五”“五十八岁”“六点八”换成数字；“十二指肠”“十字韧带”“小三阳”不受影响 |
| 客户更正 | `findRetractedDiseases` 识别“不是糖尿病”“脂肪肝是误诊”，合并时撤掉疾病及其追问回答；大模型也可返回 `removedDiseases` |
| 重新计算 | 血压、身高体重更正后，由它们算出的分级与 BMI 作废重算；客户明说的分级不覆盖 |
| 本人与家人 | “我爸有糖尿病，我自己没有”不登记；没有说明本人情况时照常登记，由客户在确认卡片核对，避免漏掉替家人投保的情形 |
| 大模型白名单 | `sanitizeRemoteFacts` 只收约定字段，空值、越界数值丢弃，防止冲掉已有信息或混入核保结论 |

### 9.4 首页产品名称

字号同时受窗口高度与宽度约束（`clamp(17px, min(2.8vh, 2.35vw), 40px)`），仍放不下时换行；险种筛选的间距随宽度收紧。11 种窗口尺寸 × 标准 / 大字两种模式下，名称均无截断、说明均无遮挡。点阵图、配色、动画与选择逻辑未改。

### 9.5 关键字段抽取评测方法

- 评测集 `tests/extraction/cases.json`：132 条对话，对话与标准答案由 AI 助手编写，先写答案、后运行，**尚未经小组成员人工复核**；覆盖一句话说全、口语数字、否定、家人病史、更正、疾病指标、用药、职业、怀孕、多疾病、逐句回答、无关内容。
- 计分：标准答案里的每个字段算一项（疾病每种各算一项）；凭空多出的字段算错。准确率 = 抽对项 ÷ 总项数。
- **离线抽取**首次盲测：第一组 64/75 = 85.3%，第二组 63/77 = 81.8%，第三组 88/105 = 83.8%，未达到 90%。三组都是前一组的错误修复后另写的新对话，只取第一次运行的成绩。一半以上的错误是漏抽，助手会继续追问；其中会写入错误信息的已修复，修复后没有再做新的盲测，所以不能认定交付版本已经达到 90%。
- **大模型抽取**：本次没有可用密钥，未测。设置环境变量 `DASHSCOPE_API_KEY` 后运行 `npx vite-node scripts/eval_extraction.ts -- --llm`。

### 9.6 测试矩阵（前端 19 套 205 项 + Rust 6 项 = 211 项全部通过）

> 其中 `knowledgeBase.test.ts` 19 项随 §9.7 新增。

| 测试套件 | 用例数 | v1.2 新增或变化 |
| :--- | :---: | :--- |
| `ruleCoverage.test.ts` | 18 | 新增：老师示例、规则与疾病关联、五种转人工原因、全部疾病不自相矛盾 |
| `caseAudit.test.ts` | 12 | 新增：问答摘要、17+4 字段、按需出现的小节、审核补充打印开关、HTML 转义、桌面端存取 |
| `spokenText.test.ts` | 18 | 新增：中文数字、客户更正、家人与他人病史、停药时间与确诊时间、TI-RADS 与职业类别区分 |
| `stepByStep.test.ts` | 5 | 到达轮次上限时列出没问到的内容 |
| `examReport.test.ts` | 11 | 不用预置结果也能本地读出官方样本的数值与异常项 |
| `aiClient.test.ts` | 14 | 大模型返回空值、越界值、核保结论与更正的处理 |
| `phase1Fixes.test.ts` | 10 | 两处断言改为按原因类型与完整规则库验证 |
| 其余 11 套 | 98 | 未变化 |

**桌面端与打包验证（2026-12-16 补跑通过）**：`cargo check`（0 warning）、`cargo test --lib`（6/6，含老库追问树自动升级单测）与 `npm run tauri:build`（产出 `UnderLens_1.2.0_x64-setup.exe`，8.71 MiB）均已通过；尚待真人实测桌面端麦克风/朗读与真实密钥大模型评测。

### 9.7 医学科普与医学知识库页面

- **数据**：[knowledgeBase.ts](../src/core/knowledgeBase.ts) 合并 `medical_knowledge.json` 与追问树，共 55 种，按身体系统归成 9 类。只做归类、检索和拼接，不新写医学说法。
- **讲解词**：病情、核保关注点、资料清单都是知识库原文，只加衔接语；结尾固定说明以核保结论为准、不提前承诺。不调用大模型。
- **各险种可能的结果**：实时统计启用中的规则与追问树，规则改了跟着变；有追问树的病以追问树为准，与裁决引擎一致。
- **界面**：[ScienceWorkspace.tsx](../src/components/knowledge/ScienceWorkspace.tsx)（客户）沿用首页点阵图，图里的字取病名中的器官或所属系统；[KnowledgeView.tsx](../src/components/admin/KnowledgeView.tsx)（后台）；[TopicHandout.tsx](../src/components/knowledge/TopicHandout.tsx) 为一页 A4 讲解单。
- **对话不丢**：从问询切到医学科普时只隐藏问询页，不卸载。切到核保工作台仍会结束当前问询，与原来一致。
- **联网模式**：源码运行时从本机 `.env.local` 读取密钥，免安装包从同一文件夹的文本文件读取；两者都只在本机提供给页面，密钥不进源码仓库，也不进构建产物。

---

## 10. v1.3 设计（2026-12-17）

### 10.1 陪伴小宠物
- [Companion.tsx](../src/components/client/Companion.tsx) 用 SVG 画造型、CSS 做动作；状态有空闲、倾听、思考、高兴、关心、打盹六种，由页面当前状态决定。系统设置了“减少动画”时不循环动。
- 说的话全部在 [companionLines.ts](../src/core/companionLines.ts) 里预先写好，只解释题目和去哪里找，不暗示怎么答更有利，不许诺结果。

### 10.2 职业换算
- [occupation.ts](../src/core/occupation.ts) 沿用原有职业换算表，补上每一类的叫法和示例；测试保证每个示例都能换算回本类。
- 各险种对某类职业的处理由 `occupationOutcome` 实时取自规则库。

### 10.3 类似情况对比
- [similarCases.ts](../src/core/similarCases.ts) 的三种参照都来自规则引擎或本机台账，没有编造的示例案件。对比只展示，不改变本次结论。
- 旧案只取同险种、有相同疾病、已经复核、且不是同一次咨询的案件，最多 3 件；年龄只显示到年代。

### 10.4 多次核保与后台修改
- 同一次咨询用同一个会话编号，每确认一次新增一件案件；[recordHistory.ts](../src/core/recordHistory.ts) 按会话归组并对比前后差异。
- [caseRevision.ts](../src/core/caseRevision.ts) 负责后台修改：结论仍由规则引擎重新给出，客户当时的问答摘要不改，改动写入 `audit.revisions`。
- 存储沿用原来的表：`revisions` 随 `audit` 打包在 `facts` 里。桌面版没有整条更新的命令，用“删旧存新”，存新失败时把旧记录放回。

### 10.5 单证版式
- [formDocument.ts](../src/core/formDocument.ts) 生成正文与样式，预览、打印和导出的 HTML 用同一份；客户输入统一转义。
- [reportDocument.ts](../src/core/reportDocument.ts) 是内部报告，[consultDocument.ts](../src/core/consultDocument.ts) 是客户意见书。意见书不出现规则编号；从“我的 → 咨询记录”重新导出时以台账为准，核保员改判后不再引用原来的规则。

### 10.6 手机页面
- 全部规则在 [mobile.css](../src/mobile.css)，宽度 760px 以内生效；桌面版窗口最小 1024px，不受影响。
- `npm run dev:phone` 监听局域网；[vite.config.ts](../vite.config.ts) 只把密钥交给本机地址。非 https 下浏览器不提供麦克风和剪贴板接口：语音按钮不显示，复制改用兼容写法。

### 10.7 补充核保规则
- 规则全部写在 [rules_extra.json](../data/rules_extra.json)，引擎不含任何病名判断。每条带三个说明字段：`since`（从哪个版本开始有）、`basis`（老师材料 / 公开医学资料 / 项目组口径）、`review_focus`（需要重点审核）。
- **取舍顺序**：老师规则已有的不碰 → 老师材料能推出来的照做 → 有公开医学资料的写明出处 → 其余从严并标明是模拟口径。描述第一句是给客户看的，后面是依据，只在后台和报告里显示。
- **意外险**：默认标准体；会直接造成事故或说不清是病还是意外的，除外相应事故；重度失能与器官衰竭拒保。做法沿用老师对精神疾病、酒精依赖“除外相应事故”的写法。
- **防癌险**：恶性肿瘤拒保；与某种癌症有明确关联的，只除外那一种；原因不明的症状先延期；其余标准体。
- **同病同险种只有一条只写病名的规则**，由 [supplementRules.test.ts](../src/core/__tests__/supplementRules.test.ts) 保证；同一文件还检查没有漏病、没有落空的档位、老师规则已有的结论不变。
- **升级**：[projectSeed.ts](../src/core/projectSeed.ts) 比较 `since` 与库里记录的版本，只补之后新增的；更早版本里就有、现在库里没有的视为被核保师删除，不补回。

### 10.8 助手说话风格
- 五种人设写在 [persona.ts](../src/core/persona.ts)：名字、介绍、朗读快慢、给模型的人设提示词、预先写好的说法。选择存在设置项 `assistant_persona`。
- **分工**：状态机给出这一轮要问的要点（`ask`）和标准说法，人设只负责怎么说。消息里存着 `ask`，中途换人时用同一个问题重说一遍，选项不变。
- **模型改写的检查**（`acceptRestyled`）：要点必须原样出现且只出现一次；不许出现结论词、安慰性或诊断性的话、没来由的数字；长度有上限。任何一项不过就用写好的说法。点选项时直接用写好的说法，不等模型；改写最多等 8 秒。
- 标准风格“小镜”不调用模型，文字与原来一致。

### 10.9 “我的”页面
- [MyWorkspace.tsx](../src/components/me/MyWorkspace.tsx)：与选品、医学科普共用同一套舞台（`stage`）。没翻开时是大列表加点阵图，每一项的字和底色在 [palettes.ts](../src/components/plate/palettes.ts) 的 `MY_PLATES`；翻开后左边是内容，右边是小图和其他各项的入口。手机上图在上、列表在下，翻开后只留内容。有事要办的（等您补资料、未读消息、提醒到期）在列表里一直显示。固定文字集中在 [serviceTexts.ts](../src/core/serviceTexts.ts)，只写系统实际的做法。
- **咨询记录**：没聊完的取自会话表里有对话、还没有案件的会话；“接着聊”恢复对话、已填信息和问到的位置。信息卡上的手动修改也会随会话保存。
- **消息通知**（[notices.ts](../src/core/notices.ts)）：由台账现算，不另存消息；只记哪些看过（`notices_read`）。
- **评价**：按案件编号存在设置项 `case_feedback`，不改案件内容。
- **版本**：打包时生成 `version.json`，与正在运行的编号比较；桌面版没有更新服务器，如实说明要重新安装。
- **删除**：网页版直接删；桌面版没有删会话的命令，改为清空内容并标记 `deleted`。清空资料不动规则、产品、模型接入和界面设置。

### 10.10 使用前同意
- [consent.ts](../src/core/consent.ts)：分“在本机记录”和“发给模型”两项，存在设置项 `health_consent`，同时记下当时同意的服务地址。服务地址变了就重新问。
- 没同意发送时，`ClientWorkspace` 直接不用模型，走本机识别。语音仍是单独一项同意。
- “换下一位”会清掉同意，下一位要重新问。

### 10.11 打不开的链接与其他反馈
- [LinkOut.tsx](../src/components/ui/LinkOut.tsx)：点击后约 1 秒，页面仍在最前面，就认为新窗口没打开，显示网址。桌面版用 Tauri 新窗口打开，失败时同样显示网址。
- 打印、复制、下载的结果统一由 [PaperActions.tsx](../src/components/ui/PaperActions.tsx) 写出来。

### 10.12 补资料往来
- [caseExchange.ts](../src/core/caseExchange.ts)：来往存在案件的 `audit.exchanges`，桌面版随案件信息一起存，不用新建表。同一时间最多一份没答复的清单；撤回也留痕。
- **清单从哪来**（`suggestAskItems`）：先列规则引擎判断时缺的信息，再列命中的病种正式投保要带的资料，核保员可以另外写。
- **客户答复**（`answerExchange`）：信息有变，走与后台修改相同的 `reviseCase`，修改人记为“客户本人”；只写了文字，结论不变。两种情况都退回待复核，原来的人工改判针对旧资料，恢复成系统结论。
- **答复里的话**（`factsFromAnswers`）：交之前用本机抽取认一遍，认出新信息就填进表里请客户核对，再点一次才真正提交；不调用模型，姓名和手机号不从这里改。
- 上传复查报告沿用 §10.10 的同意（[useConsentGate.tsx](../src/components/client/useConsentGate.tsx)）：没同意发送就只在本机识别。案件里只记文件名和识别结果。

### 10.13 以后怎样会更好
- [improvement.ts](../src/core/improvement.ts)：程序里没有写任何门槛，只决定“哪些项可以变、往哪边变、每步多少”，每一步都交给规则引擎算，结论真的变好才列出来。
- **可以变的**：体重（每次 1 公斤，到正常 BMI 为止）、血压、空腹血糖、病情程度、肝功能、抽烟、喝酒、孕期、确诊年数。**不动的**：病名、并发症、职业、性别。
- **怎么算更好**：依次比较结论轻重、要不要人工、加费多少、除外几项、延期多久。单项都调不到最好时，再试几项一起达到理想状态。
- 只列真实变化后的结果，并提醒如实告知，避免变成“怎么填才能过”的提示。

### 10.14 复查提醒
- [reminders.ts](../src/core/reminders.ts)：存在设置项 `recheck_reminders`，一次咨询一个，再设就是改日子。默认日子取延期月数，没有延期则 3 个月。
- 到期后由 `buildNotices` 生成通知。日历文件按 iCalendar 格式生成，每行不超过 75 字节，不写病名。

### 10.15 家人档案
- [family.ts](../src/core/family.ts)：存在设置项 `family_members`，按称呼区分，最多 8 份，手机号只存遮住中间四位的。
- 对比表复用 §10.3 的 `compareProducts`，每一格就是规则引擎直接算的结果。年龄、性别、职业、身高体重、有没有生病缺一项就不给结论。

### 10.16 改规则先看影响与办理情况看板
- [ruleImpact.ts](../src/core/ruleImpact.ts)：改前、改后两套规则各算一遍，比较结论、条款和是否转人工。对象有三类：台账里同险种的旧案件；常见病（其余信息按健康成年人填）；照着这条规则造的客户，每个数值门槛取差一点、刚好、多一点三种。编辑时停手 0.35 秒后才算。
- 保存、停用、启用、删除时的影响写进规则修改记录的 `impact`。批量导入、整库替换和重置不试算。
- [operations.ts](../src/core/operations.ts)：看板数字由台账和评价现算，没有预置数据。点里写结论的字，因为“延期”和“转人工”的颜色接近，色觉异常的人分不清。
