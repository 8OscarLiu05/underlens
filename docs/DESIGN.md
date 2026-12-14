# 核镜（UnderLens）— 智能预核保工作台系统设计文档（DESIGN）

> **课程背景**：《保险运营程序设计与实践》模块 3 · Vibe Coding 实践（瑞泰人寿保险有限公司命题）  
> **文档性质**：课程交付物 ③ · 系统架构与详细设计文档  
> **适用版本**：v0.1.0（Tauri 2.12.1 + React 19 + TypeScript + Rust / SQLite）  
> **最后更新**：2026-12-14

---

## 1. 总体技术架构与选型决策

### 1.1 技术栈选型

| 架构层级 | 核心技术选型 | 工程选型理由与职责边界 |
| :--- | :--- | :--- |
| **桌面容器与原生壳层** | **Tauri 2 (`2.12.1`) + Rust + WebView2** | 相比 Electron 内存占用低、Windows NSIS `.exe` 安装包轻量；静态链接原生能力，中文课程路径下零原生模块编译问题；支持未来扩展 Android `.apk` |
| **前端应用与表现层** | **React 19 + TypeScript 5.8 + Vite 6 + Tailwind CSS v4** | 强类型保证前后端 IPC 契约与核心引擎结构一致；开发期可独立在浏览器中秒级热更新调试，与桌面端共享 100% UI 代码 |
| **本地持久化数据库** | **Rust `rusqlite`（bundled 静态编译 SQLite 3）** | 单文件零外部依赖，WAL 模式支持高可靠读写；原生免疫中文目录路径；纯浏览器开发模式自动降级至 `localStorage` 兼容层 |
| **确定性核保领域层** | **纯 TypeScript 领域引擎（`src/core/`）** | 与 React UI 和网络层完全解耦，集中封装 DSL 编解码、AND/OR 规则求值、同义词归一化、疾病识别、13 病追问树、混合对话状态机、Excel/JSON 热替换与 17+4 报告契约，支持 Vitest 毫秒级独立单元测试 |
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
    end

    subgraph CORE["确定性核心领域层 src/core/（零 AI 裁决参与）"]
        SM["stateMachine.ts：5~10 轮混合对话状态机与本地预抽槽"]
        DM["diseaseMentions.ts + diseaseVocabulary.ts：疾病识别、烟酒隔离与归类去重"]
        ENG["engine.ts + dsl.ts + policyTerms.ts：13病决策树优先 + 677条规则求值 + 条款汇总"]
        CODEC["excelCodec.ts + jsonRuleCodec.ts + reportContract.ts：热替换编解码与17+4契约"]
    end

    subgraph RUST["Rust 原生底座 src-tauri/src/"]
        DB["db.rs：SQLite 8张表 DDL、老库自动迁移、幂等灌库、CRUD IPC"]
        PROXY["ai_proxy.rs：无 CORS HTTPS 代理（chat / list_models / ping）"]
    end

    SQLITE[("本机 SQLite 文件 underlens.db")]
    CLOUD["云端 OpenAI-Compatible 大模型网关（LLM / VLM）"]

    CUI --> SVC
    CUI --> CORE
    AUI --> SVC
    AUI --> CORE
    MUI --> SVC
    AIC --> CORE
    AIC --> PROXY
    REPO --> DB
    DB --> SQLITE
    PROXY --> CLOUD
```

### 1.3 核心架构红线：AI 能力与核保裁决 100% 物理隔离
- **AI 职责（仅限 `src/services/aiClient.ts`）**：将自然语言或体检报告图像/文本转为结构化 `Partial<CustomerFacts>` JSON 槽位；System Prompt 显式禁止大模型输出任何承保结论。
- **确定性引擎职责（锁定在 `src/core/`）**：所有 BMI 换算、血压分级、职业类别推断、13 病决策树遍历、677 条规则 DSL 求值、严格度聚合、条款清洗（拒保清条款/延期仅留月数）及未收录异常转人工判定，100% 由本地确定性函数计算，确保“同等要素在任何时间、任意模型下结论严格可复现、可审计”。

---

## 2. 工程目录结构与职责映射

```text
underlens/
├── data/                        # 脚本清洗产出的只读标准底盘资产
│   ├── rules_cleaned.json       # 677 条已解析 AST 的零冲突规则（UW-CC-001~668 + UW-DT-001~009）
│   ├── rules_cleaned.xlsx       # 对齐 10 列官方模板的可导入 Excel
│   ├── disease_trees.json       # 13 种疾病精细追问树、医学科普与核保资料清单
│   ├── synonyms.json            # 158 条规范同义词字典、枚举映射与 20 字段 Schema
│   └── cleaning_audit.json      # 88 条机器可读脏数据清洗审计日志
├── scripts/
│   ├── clean_rules.py           # 原始课程 Excel 清洗与双源融合脚本（可重复执行）
│   └── build_fonts.py           # 思源黑体/宋体 GB2312 子集裁剪脚本
├── src/
│   ├── App.tsx                  # 顶层双端壳层、全局数据状态与模型抽屉挂载
│   ├── index.css                # 视觉令牌（--u / --rail-pad / --rail）、组件样式与 @media print 隔离
│   ├── core/                    # 纯 TypeScript 确定性核心领域层（含 7 套 Vitest 单测）
│   │   ├── types.ts             # 全系统领域模型与 IPC 契约类型
│   │   ├── seedData.ts          # 静态种子数据加载与官方体检报告真值基准
│   │   ├── dsl.ts               # 20 字段确定性 DSL 解析、序列化与自然语言预览
│   │   ├── normalizer.ts        # 病名/枚举归一、BMI/血压分级/职业类别补算、手机号脱敏
│   │   ├── diseaseVocabulary.ts # 疾病识别词表、烟酒隔离词、32种癌症归类、右束支拆出规则
│   │   ├── diseaseMentions.ts   # 长词占位识别、否定/家族史处理、远端合并过滤去重
│   │   ├── policyTerms.ts       # 结论与加费/除外/延期条款联动校验及汇总红线
│   │   ├── engine.ts            # 双源核保裁决引擎（13 病树优先 + 677 条规则兜底 + 科普装配）
│   │   ├── stateMachine.ts      # 5~10 轮混合对话状态机与本地确定性抽槽器
│   │   ├── examReport.ts        # 官方体检报告内容级指纹识别与通用 PDF 带标签数值抽取
│   │   ├── excelCodec.ts        # 10 列标准 Excel 模板编解码与防重复对账 reconcileImportedRules
│   │   ├── jsonRuleCodec.ts     # JSON 规则包热替换导入导出与逐条 DSL 校验
│   │   ├── reportContract.ts    # 17+4 标准报告数据结构构造与要素拼接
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

-- 1. 产品目录表（内置 5 款原型产品，支持后台 CRUD 与防癌险拓展）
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

-- 2. 核保规则库表（首次启动幂等灌入 677 条清洗融合规则）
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
3. **安全兜底与防误套（`examReport.ts`）**：仅在未配置 Key 或远端失败且开启离线兜底、并且文本内容与官方爱康国宾样本指纹（机构 + 5 项量化数值 + 3 项阳性结论）全部吻合时，才回落官方预置真值；其他他人报告仅读取带明确标签的客观数值并提示人工补齐异常项，绝不串用他人数据。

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
状态机在 `collecting_base` → `drilling_disease` → `ready_to_confirm` → `completed` 四阶段间流转（`maxTurns = 9`）：
1. **基础槽位补全**：每轮同时融合本地确定性抽取（零延迟底盘）与云端 LLM 抽槽结果，自动补算 BMI、高血压临床分级（中国高血压防治指南 1/2/3 级）与 1–6 类职业等级；已填槽位永不重复追问。
2. **精准分级归属消歧**：通过 `resolveGradeOwner` 逐处判断文本中的「N 级」归属紧邻病名（防止“高血压 2 级，甲状腺结节 TI-RADS 4 级”串位），抽取结节最大径时显式排除 `mmHg` 血压单位避免误读。
3. **13 病多级追问树推进**：命中 6 种多级树疾病时沿树节点推送标准选项胶囊，支持支气管扩张「按照现症处理」的 `redirect_to_answer` 跳转；命中常规多条件疾病时反推缺失的 DSL 字段精准补问。

### 5.3 双源核保裁决引擎流水线（`engine.ts` + `policyTerms.ts`）

```mermaid
flowchart LR
    S1["1. normalizeCustomerFacts：同义归一、轻至中度转轻度、自动算BMI与血压分级"] --> S2["2. 13病精细决策树优先评估：走完路径直接产出分险种结论并记入覆盖集"]
    S2 --> S3["3. 677条通用规则按priority升序匹配：已由精细树裁决的单病兜底规则自动跳过防冲突"]
    S3 --> S4["4. 覆盖标记与未收录审计：孕产规则覆盖妊娠、BMI覆盖体格肥胖、未收录异常转人工"]
    S4 --> S5["5. 严格度聚合与条款清洗：标准体 < 加费 < 除外 < 转人工 < 延期 < 拒保"]
    S5 --> S6["6. 科普与资料清单装配：13病知识库 + 高频专题 + 强制免责声明"]
```

- **条款清洗红线（`summarizeMatchedTerms`）**：
  - 最终结论为 `拒保`：加费、除外、延期统一清为 `-`；
  - 最终结论为 `延期承保`：仅汇总最大延期月数，加费与除外清为 `-`；
  - 最终结论为 `加费承保` / `除外责任` / `转人工`：保留适用条款供展示与复核参考；所有命中规则明细始终完整留痕。
- **人工改判一致性（`policyTerms.ts`）**：核保员在后台仅「人工调整」可修改最终结论并受条款必填/数值范围约束；改选「已确认」或「退回待复核」时自动按 `matchedRules` 重新还原系统原判与原判条款。

### 5.4 疾病识别与远端合并安全防线（`diseaseMentions.ts`）
- **长词占位与防嵌套**：候选词按长度降序匹配并占位，防止「不完全左束支传导阻滞」拆出「束支传导阻滞」误拒、「非酒精性脂肪肝」误判为「酒精性脂肪肝」；将「右束支传导阻滞 / 不完全性右束支传导阻滞 / 完全性右束支传导阻滞」显式占位拆出，落入未收录转人工而非连坐多束支拒保。
- **上下文与否定防护**：屏蔽「喘气胸闷」「远视力」「物流产品」「宫颈癌筛查」「肿瘤科医生」等伪命中；支持前置/并列/后置否定及「X 家族史」分离。
- **远端结果清洗去重（`mergeExtractedDiseases`）**：`isLifestyleDiseaseTerm` 严格拦截远端模型误塞进 `diseases` 的「吸烟/抽烟/饮酒/喝酒/吸烟史/酒精摄入」（绝不误伤「酒精性脂肪肝」「烟雾病」），并把远端返回的部位癌症（如「肺癌」）与本地归类（「除甲癌外的恶性肿瘤」）合并去重；若规则库存在具体病名规则则优先保留具体病名。

### 5.5 规则热替换防重复对账与 17+4 打印隔离
- **Excel 10 列无损对账（`excelCodec.ts`）**：导入无编号的 10 列模板时，`reconcileImportedRules` 依次按 `(险种, 条件表达式, 结论)` → `(险种, 条件表达式)` → `(险种, 规则名称)` 对账复用既有 `ruleCode` 与启停态，新规则按最大 `UW-CC-xxx` 顺延编号，彻底消除导出再导回造成的规则翻倍与加费累加。
- **矢量 A4 打印隔离（`index.css`）**：打印态使用 CSS 选择器 `body:has(.print-report-sheet) *:not(:has(.print-report-sheet), .print-report-sheet, .print-report-sheet *) { display: none !important; }` 与祖先 `display: contents`，使浏览器/WebView2 仅排版 `.print-report-sheet` 本身，解决弹窗遮罩截断与多出空白尾页问题；17+4 报告固定微软雅黑排版，与主界面字体严格隔离。

---

## 6. 视觉系统与交互架构设计（M3.5）

- **视觉意象**：以体检「色盲检查图（Ishihara Plate）」为核心隐喻，通过 [plateEngine.ts](../src/components/plate/plateEngine.ts) 在 Canvas 内执行密排圆点物理布局与过渡动画（支持系统 `prefers-reduced-motion` 自动降级）；五款产品各藏一字，六种结论各有一字一色，后台概览以 677 颗可交互圆点呈现真实规则分布。
- **空间与缩放体系**：全站字号与间距挂钩响应令牌 `--u: clamp(1px, min(0.72px + 0.0203vw, 0.62px + 0.0432vh), 1.24px)`；后台侧栏独立使用 `--rail-pad: calc(28 * var(--u))` 与 `--rail: calc(208 * var(--u))`，确保 1024×700、1380×880、1920×1080 与 2K 全屏下顶栏双端切换与主区标题、模型入口与主区右缘误差均为 0.0px。
- **全自研纸面浮层与无边框自绘顶栏**：桌面端启用无边框带阴影窗口（`decorations: false`、`shadow: true`），将窗口拖拽区与最小化/最大化还原/关闭按钮（`WindowControls`）融合进既有顶栏，消除原生白色标题栏割裂感；抽屉（`Drawer`）、居中确认纸卡（`ConfirmDialog`）、纸面下拉（`SelectMenu`）、可搜索模型组合框（`ModelComboBox`）与整屏打印预览（`PaperDesk`）统一通过 `createPortal` 挂载至 `document.body`，并在捕获阶段分层拦截 `Escape` 键，全站 0 处原生 `window.confirm` 与原生 `<select>`。
- **离线字体子集**：通过 [build_fonts.py](../scripts/build_fonts.py) 裁剪思源黑体与思源宋体 GB2312 全量汉字子集（WOFF2，合计约 4.3 MB，SIL OFL 1.1 协议随包分发）。

---

## 7. 数据清洗与测试验证报告

### 7.1 规则库清洗融合统计（88 条审计留痕）
- 输入：原始 `rule_export_规则清单.xlsx`（683 条）+ `作业材料.xlsx`（13 种疾病精细树）
- 输出：677 条零冲突规则（去重 15 条 + 缺口补齐 9 条）、13 棵疾病树、158 条同义词映射、0 条未解析 DSL 子句、0 组同险种重复条件冲突、0 条残留英文 slug 或 `disease_` 前缀。

### 7.2 自动化测试矩阵（共 75 项全绿）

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
- **打包构建验证**：通过 `npm run typecheck`、`npm run build`、`cargo check` 与 `npm run tauri:build` 全量构建；已产出 Windows NSIS 独立安装包 `src-tauri/target/release/bundle/nsis/UnderLens_0.1.0_x64-setup.exe`（8.67 MiB，含内嵌静态 SQLite、离线字体与 PDF 解析 Worker，零外部依赖）及独立可执行程序 `src-tauri/target/release/underlens.exe`（19.37 MiB），并已通过无边框融合顶栏实机验收。Android `.apk` 打包当前暂待（已保留 Tauri 2 `mobile_entry_point` 入口宏供后续按需拓展）。
