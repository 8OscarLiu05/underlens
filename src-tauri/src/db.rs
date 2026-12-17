use chrono::Local;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use tauri::State;

pub struct DbState(pub Mutex<Connection>);

const SEED_RULES_JSON: &str = include_str!("../../data/rules_cleaned.json");
const SEED_DISEASES_JSON: &str = include_str!("../../data/disease_trees.json");
/// 项目组补充的高频病追问树；与上面的 13 种分开存放，避免重跑清洗脚本时被覆盖
const SEED_EXTRA_DISEASES_JSON: &str = include_str!("../../data/disease_trees_extra.json");

fn now_iso() -> String {
    Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductRecord {
    pub id: String,
    pub code: String,
    pub name: String,
    pub product_type: String,
    pub max_coverage: String,
    pub age_min: i32,
    pub age_max: i32,
    pub occupation_max: i32,
    pub summary: String,
    pub tags: Vec<String>,
    pub enabled: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuleRecord {
    pub rule_code: String,
    pub source: String,
    pub source_excel_row: Option<i32>,
    pub rule_name: String,
    pub product_type: String,
    pub rule_type: String,
    pub priority: i32,
    pub condition_expr: String,
    pub and_clauses: Value,
    pub or_clauses: Value,
    pub conclusion: String,
    pub extra_rate: Option<f64>,
    pub exclusion_parts: String,
    pub defer_months: Option<i32>,
    pub description: String,
    pub enabled: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord {
    pub id: String,
    pub product_code: String,
    pub product_name: String,
    pub product_type: String,
    pub customer_name: String,
    pub customer_phone: String,
    pub status: String,
    pub turn_count: i32,
    pub facts: Value,
    pub state: Value,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageRecord {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub content: String,
    pub meta: Value,
    pub created_at: String,
}

/// 核保员保存复核时更新的字段
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaseReviewUpdate {
    pub case_id: i64,
    pub review_status: String,
    pub final_conclusion: String,
    pub exclusion_parts: String,
    pub extra_rate_info: String,
    pub defer_months_info: String,
    pub reviewer_name: String,
    pub review_note: String,
    pub work_order_no: String,
    pub transfer_to_human: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnderwritingCaseRecord {
    pub id: Option<i64>,
    pub case_no: String,
    pub session_id: String,
    pub task_id: String,
    pub customer_name: String,
    pub customer_phone_masked: String,
    pub product_name: String,
    pub product_code: String,
    pub product_type: String,
    pub auto_conclusion: String,
    pub final_conclusion: String,
    pub facts_summary: String,
    pub facts: Value,
    pub exclusion_parts: String,
    pub extra_rate_info: String,
    pub defer_months_info: String,
    pub transfer_to_human: bool,
    pub work_order_no: String,
    pub matched_rule_codes: String,
    pub matched_rules: Value,
    pub unmatched_anomalies: Value,
    pub disclaimer: String,
    pub review_status: String,
    pub reviewer_name: String,
    pub review_note: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderProfile {
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub base_url: String,
    pub api_key: String,
    pub chat_model: String,
    pub vision_model: String,
    #[serde(default)]
    pub temperature: Option<f64>,
    #[serde(default)]
    pub reasoning_effort: String,
    pub timeout_secs: i32,
    pub extra_headers: HashMap<String, String>,
    pub notes: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapPayload {
    pub db_path_ready: bool,
    pub products: Vec<ProductRecord>,
    pub rules: Vec<RuleRecord>,
    pub disease_trees: Vec<Value>,
    pub providers: Vec<AiProviderProfile>,
    pub settings: HashMap<String, String>,
    pub cases: Vec<UnderwritingCaseRecord>,
}

pub fn init_database(db_path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(db_path).map_err(|e| format!("打开数据库失败: {e}"))?;
    conn.execute_batch(
        r#"
        PRAGMA journal_mode = WAL;
        PRAGMA foreign_keys = ON;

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

        CREATE TABLE IF NOT EXISTS disease_trees (
            disease_id TEXT PRIMARY KEY,
            category TEXT NOT NULL,
            name TEXT NOT NULL,
            english_name TEXT NOT NULL DEFAULT '',
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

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

        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        "#,
    )
    .map_err(|e| format!("建表失败: {e}"))?;

    migrate_ai_providers_schema(&conn)?;
    seed_products_if_empty(&conn)?;
    seed_rules_if_empty(&conn)?;
    sync_seed_diseases(&conn, SEED_DISEASES_JSON, "disease_trees.json")?;
    sync_seed_diseases(&conn, SEED_EXTRA_DISEASES_JSON, "disease_trees_extra.json")?;
    seed_providers_and_settings_if_empty(&conn)?;

    Ok(conn)
}

/// 兼容历史数据库：允许 ai_providers.temperature 为 NULL，并补齐 reasoning_effort 列
fn migrate_ai_providers_schema(conn: &Connection) -> Result<(), String> {
    let mut stmt = conn
        .prepare("PRAGMA table_info(ai_providers)")
        .map_err(|e| format!("读取 ai_providers 表结构失败: {e}"))?;
    let cols = stmt
        .query_map([], |r| {
            Ok((r.get::<_, String>(1)?, r.get::<_, i32>(3)?))
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);

    let temp_notnull = cols.iter().any(|(name, notnull)| name == "temperature" && *notnull != 0);
    let has_reasoning_effort = cols.iter().any(|(name, _)| name == "reasoning_effort");
    if !temp_notnull && has_reasoning_effort {
        return Ok(());
    }

    let reasoning_select = if has_reasoning_effort {
        "COALESCE(reasoning_effort, '')"
    } else {
        "''"
    };

    let sql = format!(
        "BEGIN IMMEDIATE;
         CREATE TABLE ai_providers_migrated (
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
             extra_headers_json TEXT NOT NULL DEFAULT '{{}}',
             notes TEXT NOT NULL DEFAULT '',
             updated_at TEXT NOT NULL
         );
         INSERT INTO ai_providers_migrated (
             id, name, vendor, base_url, api_key, chat_model, vision_model,
             temperature, reasoning_effort, timeout_secs, extra_headers_json, notes, updated_at
         )
         SELECT
             id, name, vendor, base_url, api_key, chat_model, vision_model,
             temperature, {reasoning_select}, timeout_secs, extra_headers_json, notes, updated_at
         FROM ai_providers;
         DROP TABLE ai_providers;
         ALTER TABLE ai_providers_migrated RENAME TO ai_providers;
         COMMIT;"
    );

    if let Err(e) = conn.execute_batch(&sql) {
        let _ = conn.execute_batch("ROLLBACK;");
        return Err(format!("迁移 ai_providers 表结构失败: {e}"));
    }
    Ok(())
}

fn seed_products_if_empty(conn: &Connection) -> Result<(), String> {
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM products", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if count > 0 {
        return Ok(());
    }
    let ts = now_iso();
    let defaults = [
        (
            "prod-life-004",
            "LIFE-004",
            "定期寿险家庭版",
            "寿险",
            "最高保额 100 万",
            0,
            60,
            4,
            "面向家庭经济支柱的高性价比定期寿险，覆盖身故与全残保障。",
            r#"["家庭支柱","身故全残","0-60岁"]"#,
        ),
        (
            "prod-health-001",
            "HEALTH-001",
            "安心健康保2024",
            "健康险",
            "年度限额 200 万",
            0,
            65,
            4,
            "覆盖住院医疗、特殊门诊、重疾医疗与门急诊报销的综合百万医疗方案。",
            r#"["百万医疗","住院+门急诊","体检报告演示首选"]"#,
        ),
        (
            "prod-ci-001",
            "CI-001",
            "守护重疾保终身版",
            "重疾险",
            "基本保额最高 80 万",
            0,
            65,
            4,
            "涵盖 120 种重疾与 60 种轻中症，支持多次赔付并可附加防癌责任。",
            r#"["120种重疾","多次赔付","终身保障"]"#,
        ),
        (
            "prod-acc-001",
            "ACC-001",
            "出行意外保综合计划",
            "意外险",
            "意外身故/伤残 100 万",
            0,
            65,
            4,
            "包含一般意外身故伤残、意外医疗及航空/轨交公共交通额外赔付。",
            r#"["综合意外","交通额外赔","1-4类职业"]"#,
        ),
        (
            "prod-life-005",
            "LIFE-005",
            "福满家园定期寿险2026",
            "寿险",
            "最高保额 200 万",
            0,
            60,
            4,
            "2026 升级版家庭定寿，可选夫妻互保与猝死额外给付保障。",
            r#"["2026升级","高保额","可选附加险"]"#,
        ),
    ];

    for p in defaults {
        conn.execute(
            "INSERT INTO products (id, code, name, product_type, max_coverage, age_min, age_max, occupation_max, summary, tags_json, enabled, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,1,?11)",
            params![p.0, p.1, p.2, p.3, p.4, p.5, p.6, p.7, p.8, p.9, ts],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn insert_seed_rules(conn: &mut Connection) -> Result<usize, String> {
    let parsed: Value = serde_json::from_str(SEED_RULES_JSON)
        .map_err(|e| format!("解析内置 rules_cleaned.json 失败: {e}"))?;
    let rules = parsed["rules"]
        .as_array()
        .ok_or_else(|| "rules_cleaned.json 缺少 rules 数组".to_string())?;
    let ts = now_iso();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM rules", [])
        .map_err(|e| e.to_string())?;

    let mut inserted = 0usize;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO rules (
                    rule_code, source, source_excel_row, rule_name, product_type, rule_type,
                    priority, condition_expr, and_clauses_json, or_clauses_json,
                    conclusion, extra_rate, exclusion_parts, defer_months, description, enabled, updated_at
                ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
            )
            .map_err(|e| e.to_string())?;

        for r in rules {
            let ast = &r["condition_ast"];
            let logic = ast["logic"].as_str().unwrap_or("AND");
            let clauses = ast["clauses"].clone();
            let (and_json, or_json) = if logic == "OR" {
                ("[]".to_string(), clauses.to_string())
            } else {
                (clauses.to_string(), "[]".to_string())
            };

            let extra_rate = r["extra_rate"].as_f64();
            let defer_months = r["defer_months"].as_i64().map(|v| v as i32);
            let source_row = r["source_excel_row"].as_i64().map(|v| v as i32);
            let enabled = if r["enabled"].as_bool().unwrap_or(true) { 1 } else { 0 };

            stmt.execute(params![
                r["rule_code"].as_str().unwrap_or(""),
                r["source"].as_str().unwrap_or("rule_export"),
                source_row,
                r["rule_name"].as_str().unwrap_or(""),
                r["product_type"].as_str().unwrap_or(""),
                r["rule_type"].as_str().unwrap_or("核保规则"),
                r["priority"].as_i64().unwrap_or(10) as i32,
                r["condition_expr"].as_str().unwrap_or(""),
                and_json,
                or_json,
                r["conclusion"].as_str().unwrap_or(""),
                extra_rate,
                r["exclusion_parts"].as_str().unwrap_or(""),
                defer_months,
                r["description"].as_str().unwrap_or(""),
                enabled,
                ts,
            ])
            .map_err(|e| format!("写入规则失败: {e}"))?;
            inserted += 1;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(inserted)
}

fn seed_rules_if_empty(conn: &Connection) -> Result<(), String> {
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM rules", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    if count > 0 {
        return Ok(());
    }
    let parsed: Value = serde_json::from_str(SEED_RULES_JSON)
        .map_err(|e| format!("解析内置 rules_cleaned.json 失败: {e}"))?;
    let rules = parsed["rules"]
        .as_array()
        .ok_or_else(|| "rules_cleaned.json 缺少 rules 数组".to_string())?;
    let ts = now_iso();
    conn.execute_batch("BEGIN IMMEDIATE;")
        .map_err(|e| e.to_string())?;
    let res: Result<(), String> = (|| {
        let mut stmt = conn
            .prepare(
                "INSERT INTO rules (
                    rule_code, source, source_excel_row, rule_name, product_type, rule_type,
                    priority, condition_expr, and_clauses_json, or_clauses_json,
                    conclusion, extra_rate, exclusion_parts, defer_months, description, enabled, updated_at
                ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
            )
            .map_err(|e| e.to_string())?;
        for r in rules {
            let ast = &r["condition_ast"];
            let logic = ast["logic"].as_str().unwrap_or("AND");
            let clauses = ast["clauses"].clone();
            let (and_json, or_json) = if logic == "OR" {
                ("[]".to_string(), clauses.to_string())
            } else {
                (clauses.to_string(), "[]".to_string())
            };
            stmt.execute(params![
                r["rule_code"].as_str().unwrap_or(""),
                r["source"].as_str().unwrap_or("rule_export"),
                r["source_excel_row"].as_i64().map(|v| v as i32),
                r["rule_name"].as_str().unwrap_or(""),
                r["product_type"].as_str().unwrap_or(""),
                r["rule_type"].as_str().unwrap_or("核保规则"),
                r["priority"].as_i64().unwrap_or(10) as i32,
                r["condition_expr"].as_str().unwrap_or(""),
                and_json,
                or_json,
                r["conclusion"].as_str().unwrap_or(""),
                r["extra_rate"].as_f64(),
                r["exclusion_parts"].as_str().unwrap_or(""),
                r["defer_months"].as_i64().map(|v| v as i32),
                r["description"].as_str().unwrap_or(""),
                if r["enabled"].as_bool().unwrap_or(true) { 1 } else { 0 },
                ts,
            ])
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    })();
    match res {
        Ok(()) => conn.execute_batch("COMMIT;").map_err(|e| e.to_string()),
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK;");
            Err(e)
        }
    }
}

/// 启动时同步内置疾病追问树（13 棵课程追问树 + 8 棵项目组追问树）：
/// 疾病树表为只读知识基座，采用 UPSERT 让旧版数据库升级后也能自动刷新权威出处并补齐新增追问树。
fn sync_seed_diseases(conn: &Connection, raw_json: &str, label: &str) -> Result<(), String> {
    let parsed: Value = serde_json::from_str(raw_json)
        .map_err(|e| format!("解析 {label} 失败: {e}"))?;
    let diseases = parsed["diseases"]
        .as_array()
        .ok_or_else(|| format!("{label} 缺少 diseases 数组"))?;
    let ts = now_iso();
    for d in diseases {
        conn.execute(
            "INSERT INTO disease_trees (disease_id, category, name, english_name, payload_json, updated_at)
             VALUES (?1,?2,?3,?4,?5,?6)
             ON CONFLICT(disease_id) DO UPDATE SET
                category=excluded.category,
                name=excluded.name,
                english_name=excluded.english_name,
                payload_json=excluded.payload_json,
                updated_at=excluded.updated_at",
            params![
                d["disease_id"].as_str().unwrap_or(""),
                d["category"].as_str().unwrap_or(""),
                d["name"].as_str().unwrap_or(""),
                d["english_name"].as_str().unwrap_or(""),
                d.to_string(),
                ts,
            ],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn seed_providers_and_settings_if_empty(conn: &Connection) -> Result<(), String> {
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM ai_providers", [], |r| r.get(0))
        .map_err(|e| e.to_string())?;
    let ts = now_iso();
    if count == 0 {
        let presets = [
            (
                "preset-deepseek",
                "DeepSeek 官方接口",
                "DeepSeek",
                "https://api.deepseek.com/v1",
                "deepseek-chat",
                "",
                Some(0.2_f64),
                45_i32,
                "适合中文多轮核保问询与文本型体检报告抽取；图片体检单建议配合视觉模型使用。",
            ),
            (
                "preset-qwen-vl",
                "阿里云百炼 / 通义千问",
                "DashScope",
                "https://dashscope.aliyuncs.com/compatible-mode/v1",
                "qwen-plus",
                "qwen-vl-max",
                Some(0.2_f64),
                60_i32,
                "原生 OpenAI 兼容端点，同时支持对话与体检报告多模态识别。",
            ),
            (
                "preset-gemini-compat",
                "OpenAI 兼容聚合网关（如中转/OpenRouter）",
                "OpenAI-Compatible",
                "https://openrouter.ai/api/v1",
                "google/gemini-2.5-flash",
                "google/gemini-2.5-flash",
                None::<f64>,
                60_i32,
                "可任意改为你的第三方聚合站点 Base URL、API Key 与模型 ID。",
            ),
            (
                "preset-custom",
                "自定义第三方 API",
                "Custom",
                "http://127.0.0.1:8000/v1",
                "gpt-4o-mini",
                "gpt-4o-mini",
                None::<f64>,
                45_i32,
                "支持自建 OneAPI / NewAPI / Ollama / vLLM 等任意 OpenAI 协议接口。",
            ),
        ];
        for p in presets {
            conn.execute(
                "INSERT INTO ai_providers (id, name, vendor, base_url, api_key, chat_model, vision_model, temperature, reasoning_effort, timeout_secs, extra_headers_json, notes, updated_at)
                 VALUES (?1,?2,?3,?4,'',?5,?6,?7,'',?8,'{}',?9,?10)",
                params![p.0, p.1, p.2, p.3, p.4, p.5, p.6, p.7, p.8, ts],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    let settings_defaults = [
        ("offline_fallback_enabled", "true"),
        ("active_chat_provider_id", "preset-deepseek"),
        ("active_vision_provider_id", "preset-qwen-vl"),
        (
            "sales_card_json",
            r#"{"name":"林顾问","title":"资深保险规划师","company":"瑞泰人寿保险有限公司","phone":"138-0013-8000","wechat":"UnderLens_Advisor","slogan":"专业核保前移，让每一份保障心中有数"}"#,
        ),
    ];
    for (k, v) in settings_defaults {
        conn.execute(
            "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?1,?2,?3)",
            params![k, v, ts],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ==============================================================================
// 查询辅助函数
// ==============================================================================

fn query_products(conn: &Connection) -> Result<Vec<ProductRecord>, String> {
    let mut stmt = conn
        .prepare("SELECT id, code, name, product_type, max_coverage, age_min, age_max, occupation_max, summary, tags_json, enabled, updated_at FROM products ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let tags_str: String = r.get(9)?;
            let tags: Vec<String> = serde_json::from_str(&tags_str).unwrap_or_default();
            Ok(ProductRecord {
                id: r.get(0)?,
                code: r.get(1)?,
                name: r.get(2)?,
                product_type: r.get(3)?,
                max_coverage: r.get(4)?,
                age_min: r.get(5)?,
                age_max: r.get(6)?,
                occupation_max: r.get(7)?,
                summary: r.get(8)?,
                tags,
                enabled: r.get::<_, i32>(10)? != 0,
                updated_at: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn query_rules(conn: &Connection) -> Result<Vec<RuleRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT rule_code, source, source_excel_row, rule_name, product_type, rule_type, priority,
                    condition_expr, and_clauses_json, or_clauses_json, conclusion, extra_rate,
                    exclusion_parts, defer_months, description, enabled, updated_at
             FROM rules ORDER BY priority ASC, rule_code ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let and_str: String = r.get(8)?;
            let or_str: String = r.get(9)?;
            Ok(RuleRecord {
                rule_code: r.get(0)?,
                source: r.get(1)?,
                source_excel_row: r.get(2)?,
                rule_name: r.get(3)?,
                product_type: r.get(4)?,
                rule_type: r.get(5)?,
                priority: r.get(6)?,
                condition_expr: r.get(7)?,
                and_clauses: serde_json::from_str(&and_str).unwrap_or(Value::Array(vec![])),
                or_clauses: serde_json::from_str(&or_str).unwrap_or(Value::Array(vec![])),
                conclusion: r.get(10)?,
                extra_rate: r.get(11)?,
                exclusion_parts: r.get(12)?,
                defer_months: r.get(13)?,
                description: r.get(14)?,
                enabled: r.get::<_, i32>(15)? != 0,
                updated_at: r.get(16)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn query_disease_trees(conn: &Connection) -> Result<Vec<Value>, String> {
    let mut stmt = conn
        .prepare("SELECT payload_json FROM disease_trees ORDER BY disease_id ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let s: String = r.get(0)?;
            Ok(serde_json::from_str(&s).unwrap_or(Value::Null))
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn query_providers(conn: &Connection) -> Result<Vec<AiProviderProfile>, String> {
    let mut stmt = conn
        .prepare("SELECT id, name, vendor, base_url, api_key, chat_model, vision_model, temperature, reasoning_effort, timeout_secs, extra_headers_json, notes, updated_at FROM ai_providers ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let headers_str: String = r.get(10)?;
            let extra_headers: HashMap<String, String> =
                serde_json::from_str(&headers_str).unwrap_or_default();
            Ok(AiProviderProfile {
                id: r.get(0)?,
                name: r.get(1)?,
                vendor: r.get(2)?,
                base_url: r.get(3)?,
                api_key: r.get(4)?,
                chat_model: r.get(5)?,
                vision_model: r.get(6)?,
                temperature: r.get(7)?,
                reasoning_effort: r.get::<_, Option<String>>(8)?.unwrap_or_default(),
                timeout_secs: r.get(9)?,
                extra_headers,
                notes: r.get(11)?,
                updated_at: r.get(12)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

fn query_settings(conn: &Connection) -> Result<HashMap<String, String>, String> {
    let mut stmt = conn
        .prepare("SELECT key, value FROM app_settings")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut map = HashMap::new();
    for pair in rows {
        let (k, v) = pair.map_err(|e| e.to_string())?;
        map.insert(k, v);
    }
    Ok(map)
}

fn query_cases(conn: &Connection) -> Result<Vec<UnderwritingCaseRecord>, String> {
    let mut stmt = conn
        .prepare(
            "SELECT id, case_no, session_id, task_id, customer_name, customer_phone_masked,
                    product_name, product_code, product_type, auto_conclusion, final_conclusion,
                    facts_summary, facts_json, exclusion_parts, extra_rate_info, defer_months_info,
                    transfer_to_human, work_order_no, matched_rule_codes, matched_rules_json,
                    unmatched_anomalies_json, disclaimer, review_status, reviewer_name, review_note,
                    created_at, updated_at
             FROM underwriting_cases ORDER BY id DESC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let facts_str: String = r.get(12)?;
            let matched_str: String = r.get(19)?;
            let anomalies_str: String = r.get(20)?;
            Ok(UnderwritingCaseRecord {
                id: Some(r.get(0)?),
                case_no: r.get(1)?,
                session_id: r.get(2)?,
                task_id: r.get(3)?,
                customer_name: r.get(4)?,
                customer_phone_masked: r.get(5)?,
                product_name: r.get(6)?,
                product_code: r.get(7)?,
                product_type: r.get(8)?,
                auto_conclusion: r.get(9)?,
                final_conclusion: r.get(10)?,
                facts_summary: r.get(11)?,
                facts: serde_json::from_str(&facts_str).unwrap_or(Value::Object(Default::default())),
                exclusion_parts: r.get(13)?,
                extra_rate_info: r.get(14)?,
                defer_months_info: r.get(15)?,
                transfer_to_human: r.get::<_, i32>(16)? != 0,
                work_order_no: r.get(17)?,
                matched_rule_codes: r.get(18)?,
                matched_rules: serde_json::from_str(&matched_str).unwrap_or(Value::Array(vec![])),
                unmatched_anomalies: serde_json::from_str(&anomalies_str).unwrap_or(Value::Array(vec![])),
                disclaimer: r.get(21)?,
                review_status: r.get(22)?,
                reviewer_name: r.get(23)?,
                review_note: r.get(24)?,
                created_at: r.get(25)?,
                updated_at: r.get(26)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

// ==============================================================================
// Tauri IPC Commands
// ==============================================================================

#[tauri::command]
pub fn db_bootstrap(state: State<DbState>) -> Result<BootstrapPayload, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    Ok(BootstrapPayload {
        db_path_ready: true,
        products: query_products(&conn)?,
        rules: query_rules(&conn)?,
        disease_trees: query_disease_trees(&conn)?,
        providers: query_providers(&conn)?,
        settings: query_settings(&conn)?,
        cases: query_cases(&conn)?,
    })
}

#[tauri::command]
pub fn list_products(state: State<DbState>) -> Result<Vec<ProductRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    query_products(&conn)
}

#[tauri::command]
pub fn upsert_product(state: State<DbState>, product: ProductRecord) -> Result<ProductRecord, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = now_iso();
    let tags_json = serde_json::to_string(&product.tags).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO products (id, code, name, product_type, max_coverage, age_min, age_max, occupation_max, summary, tags_json, enabled, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
         ON CONFLICT(id) DO UPDATE SET
            code=excluded.code, name=excluded.name, product_type=excluded.product_type,
            max_coverage=excluded.max_coverage, age_min=excluded.age_min, age_max=excluded.age_max,
            occupation_max=excluded.occupation_max, summary=excluded.summary,
            tags_json=excluded.tags_json, enabled=excluded.enabled, updated_at=excluded.updated_at",
        params![
            product.id,
            product.code,
            product.name,
            product.product_type,
            product.max_coverage,
            product.age_min,
            product.age_max,
            product.occupation_max,
            product.summary,
            tags_json,
            if product.enabled { 1 } else { 0 },
            ts,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(ProductRecord { updated_at: ts, ..product })
}

#[tauri::command]
pub fn delete_product(state: State<DbState>, id: String) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM products WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn list_rules(state: State<DbState>) -> Result<Vec<RuleRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    query_rules(&conn)
}

#[tauri::command]
pub fn upsert_rule(state: State<DbState>, rule: RuleRecord) -> Result<RuleRecord, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = now_iso();
    let and_json = serde_json::to_string(&rule.and_clauses).map_err(|e| e.to_string())?;
    let or_json = serde_json::to_string(&rule.or_clauses).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO rules (
            rule_code, source, source_excel_row, rule_name, product_type, rule_type,
            priority, condition_expr, and_clauses_json, or_clauses_json,
            conclusion, extra_rate, exclusion_parts, defer_months, description, enabled, updated_at
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
        ON CONFLICT(rule_code) DO UPDATE SET
            rule_name=excluded.rule_name, product_type=excluded.product_type, rule_type=excluded.rule_type,
            priority=excluded.priority, condition_expr=excluded.condition_expr,
            and_clauses_json=excluded.and_clauses_json, or_clauses_json=excluded.or_clauses_json,
            conclusion=excluded.conclusion, extra_rate=excluded.extra_rate,
            exclusion_parts=excluded.exclusion_parts, defer_months=excluded.defer_months,
            description=excluded.description, enabled=excluded.enabled, updated_at=excluded.updated_at",
        params![
            rule.rule_code,
            rule.source,
            rule.source_excel_row,
            rule.rule_name,
            rule.product_type,
            rule.rule_type,
            rule.priority,
            rule.condition_expr,
            and_json,
            or_json,
            rule.conclusion,
            rule.extra_rate,
            rule.exclusion_parts,
            rule.defer_months,
            rule.description,
            if rule.enabled { 1 } else { 0 },
            ts,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(RuleRecord { updated_at: ts, ..rule })
}

#[tauri::command]
pub fn toggle_rule(state: State<DbState>, rule_code: String, enabled: bool) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = now_iso();
    conn.execute(
        "UPDATE rules SET enabled = ?1, updated_at = ?2 WHERE rule_code = ?3",
        params![if enabled { 1 } else { 0 }, ts, rule_code],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn delete_rule(state: State<DbState>, rule_code: String) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM rules WHERE rule_code = ?1", params![rule_code])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn replace_all_rules(state: State<DbState>, rules: Vec<RuleRecord>) -> Result<usize, String> {
    let mut conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = now_iso();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM rules", [])
        .map_err(|e| e.to_string())?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO rules (
                    rule_code, source, source_excel_row, rule_name, product_type, rule_type,
                    priority, condition_expr, and_clauses_json, or_clauses_json,
                    conclusion, extra_rate, exclusion_parts, defer_months, description, enabled, updated_at
                ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)",
            )
            .map_err(|e| e.to_string())?;
        for r in &rules {
            let and_json = serde_json::to_string(&r.and_clauses).map_err(|e| e.to_string())?;
            let or_json = serde_json::to_string(&r.or_clauses).map_err(|e| e.to_string())?;
            stmt.execute(params![
                r.rule_code,
                r.source,
                r.source_excel_row,
                r.rule_name,
                r.product_type,
                r.rule_type,
                r.priority,
                r.condition_expr,
                and_json,
                or_json,
                r.conclusion,
                r.extra_rate,
                r.exclusion_parts,
                r.defer_months,
                r.description,
                if r.enabled { 1 } else { 0 },
                ts,
            ])
            .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(rules.len())
}

#[tauri::command]
pub fn import_rules_merge(state: State<DbState>, rules: Vec<RuleRecord>) -> Result<usize, String> {
    let mut conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = now_iso();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    {
        let mut stmt = tx
            .prepare(
                "INSERT INTO rules (
                    rule_code, source, source_excel_row, rule_name, product_type, rule_type,
                    priority, condition_expr, and_clauses_json, or_clauses_json,
                    conclusion, extra_rate, exclusion_parts, defer_months, description, enabled, updated_at
                ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17)
                ON CONFLICT(rule_code) DO UPDATE SET
                    rule_name=excluded.rule_name, product_type=excluded.product_type, rule_type=excluded.rule_type,
                    priority=excluded.priority, condition_expr=excluded.condition_expr,
                    and_clauses_json=excluded.and_clauses_json, or_clauses_json=excluded.or_clauses_json,
                    conclusion=excluded.conclusion, extra_rate=excluded.extra_rate,
                    exclusion_parts=excluded.exclusion_parts, defer_months=excluded.defer_months,
                    description=excluded.description, enabled=excluded.enabled, updated_at=excluded.updated_at",
            )
            .map_err(|e| e.to_string())?;
        for r in &rules {
            let and_json = serde_json::to_string(&r.and_clauses).map_err(|e| e.to_string())?;
            let or_json = serde_json::to_string(&r.or_clauses).map_err(|e| e.to_string())?;
            stmt.execute(params![
                r.rule_code,
                r.source,
                r.source_excel_row,
                r.rule_name,
                r.product_type,
                r.rule_type,
                r.priority,
                r.condition_expr,
                and_json,
                or_json,
                r.conclusion,
                r.extra_rate,
                r.exclusion_parts,
                r.defer_months,
                r.description,
                if r.enabled { 1 } else { 0 },
                ts,
            ])
            .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(rules.len())
}

#[tauri::command]
pub fn reset_rules_to_seed(state: State<DbState>) -> Result<usize, String> {
    let mut conn = state.0.lock().map_err(|e| e.to_string())?;
    insert_seed_rules(&mut conn)
}

#[tauri::command]
pub fn list_sessions(state: State<DbState>) -> Result<Vec<SessionRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT id, product_code, product_name, product_type, customer_name, customer_phone, status, turn_count, facts_json, state_json, created_at, updated_at FROM sessions ORDER BY updated_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let facts_str: String = r.get(8)?;
            let state_str: String = r.get(9)?;
            Ok(SessionRecord {
                id: r.get(0)?,
                product_code: r.get(1)?,
                product_name: r.get(2)?,
                product_type: r.get(3)?,
                customer_name: r.get(4)?,
                customer_phone: r.get(5)?,
                status: r.get(6)?,
                turn_count: r.get(7)?,
                facts: serde_json::from_str(&facts_str).unwrap_or(Value::Object(Default::default())),
                state: serde_json::from_str(&state_str).unwrap_or(Value::Object(Default::default())),
                created_at: r.get(10)?,
                updated_at: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn upsert_session(state: State<DbState>, session: SessionRecord) -> Result<SessionRecord, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = now_iso();
    let created = if session.created_at.is_empty() { ts.clone() } else { session.created_at.clone() };
    let facts_json = serde_json::to_string(&session.facts).map_err(|e| e.to_string())?;
    let state_json = serde_json::to_string(&session.state).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO sessions (id, product_code, product_name, product_type, customer_name, customer_phone, status, turn_count, facts_json, state_json, created_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
         ON CONFLICT(id) DO UPDATE SET
            customer_name=excluded.customer_name, customer_phone=excluded.customer_phone,
            status=excluded.status, turn_count=excluded.turn_count,
            facts_json=excluded.facts_json, state_json=excluded.state_json, updated_at=excluded.updated_at",
        params![
            session.id,
            session.product_code,
            session.product_name,
            session.product_type,
            session.customer_name,
            session.customer_phone,
            session.status,
            session.turn_count,
            facts_json,
            state_json,
            created,
            ts,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(SessionRecord { created_at: created, updated_at: ts, ..session })
}

#[tauri::command]
pub fn list_messages(state: State<DbState>, session_id: String) -> Result<Vec<MessageRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT id, session_id, role, content, meta_json, created_at FROM messages WHERE session_id = ?1 ORDER BY created_at ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![session_id], |r| {
            let meta_str: String = r.get(4)?;
            Ok(MessageRecord {
                id: r.get(0)?,
                session_id: r.get(1)?,
                role: r.get(2)?,
                content: r.get(3)?,
                meta: serde_json::from_str(&meta_str).unwrap_or(Value::Object(Default::default())),
                created_at: r.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn append_message(state: State<DbState>, message: MessageRecord) -> Result<MessageRecord, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = if message.created_at.is_empty() { now_iso() } else { message.created_at.clone() };
    let meta_json = serde_json::to_string(&message.meta).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT OR REPLACE INTO messages (id, session_id, role, content, meta_json, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
        params![message.id, message.session_id, message.role, message.content, meta_json, ts],
    )
    .map_err(|e| e.to_string())?;
    Ok(MessageRecord { created_at: ts, ..message })
}

#[tauri::command]
pub fn list_cases(state: State<DbState>) -> Result<Vec<UnderwritingCaseRecord>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    query_cases(&conn)
}

#[tauri::command]
pub fn create_case(
    state: State<DbState>,
    record: UnderwritingCaseRecord,
) -> Result<UnderwritingCaseRecord, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = if record.created_at.is_empty() { now_iso() } else { record.created_at.clone() };
    let facts_json = serde_json::to_string(&record.facts).map_err(|e| e.to_string())?;
    let matched_json = serde_json::to_string(&record.matched_rules).map_err(|e| e.to_string())?;
    let anomalies_json = serde_json::to_string(&record.unmatched_anomalies).map_err(|e| e.to_string())?;

    conn.execute(
        "INSERT INTO underwriting_cases (
            case_no, session_id, task_id, customer_name, customer_phone_masked,
            product_name, product_code, product_type, auto_conclusion, final_conclusion,
            facts_summary, facts_json, exclusion_parts, extra_rate_info, defer_months_info,
            transfer_to_human, work_order_no, matched_rule_codes, matched_rules_json,
            unmatched_anomalies_json, disclaimer, review_status, reviewer_name, review_note,
            created_at, updated_at
        ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26)",
        params![
            record.case_no,
            record.session_id,
            record.task_id,
            record.customer_name,
            record.customer_phone_masked,
            record.product_name,
            record.product_code,
            record.product_type,
            record.auto_conclusion,
            record.final_conclusion,
            record.facts_summary,
            facts_json,
            record.exclusion_parts,
            record.extra_rate_info,
            record.defer_months_info,
            if record.transfer_to_human { 1 } else { 0 },
            record.work_order_no,
            record.matched_rule_codes,
            matched_json,
            anomalies_json,
            record.disclaimer,
            record.review_status,
            record.reviewer_name,
            record.review_note,
            ts,
            ts,
        ],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    Ok(UnderwritingCaseRecord {
        id: Some(id),
        created_at: ts.clone(),
        updated_at: ts,
        ..record
    })
}

fn apply_case_review(conn: &Connection, review: &CaseReviewUpdate) -> Result<(), String> {
    let updated = conn
        .execute(
            "UPDATE underwriting_cases
             SET review_status=?1, final_conclusion=?2, exclusion_parts=?3, extra_rate_info=?4,
                 defer_months_info=?5, reviewer_name=?6, review_note=?7, work_order_no=?8,
                 transfer_to_human=?9, updated_at=?10
             WHERE id=?11",
            params![
                review.review_status,
                review.final_conclusion,
                review.exclusion_parts,
                review.extra_rate_info,
                review.defer_months_info,
                review.reviewer_name,
                review.review_note,
                review.work_order_no,
                if review.transfer_to_human { 1 } else { 0 },
                now_iso(),
                review.case_id,
            ],
        )
        .map_err(|e| e.to_string())?;
    if updated == 0 {
        return Err("未找到该核保案件，复核结果没有保存".to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn update_case_review(state: State<DbState>, review: CaseReviewUpdate) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    apply_case_review(&conn, &review)
}

#[tauri::command]
pub fn delete_case(state: State<DbState>, case_id: i64) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM underwriting_cases WHERE id = ?1", params![case_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn list_providers(state: State<DbState>) -> Result<Vec<AiProviderProfile>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    query_providers(&conn)
}

fn save_provider_row(conn: &Connection, provider: AiProviderProfile) -> Result<AiProviderProfile, String> {
    let ts = now_iso();
    let headers_json = serde_json::to_string(&provider.extra_headers).map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO ai_providers (id, name, vendor, base_url, api_key, chat_model, vision_model, temperature, reasoning_effort, timeout_secs, extra_headers_json, notes, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
         ON CONFLICT(id) DO UPDATE SET
            name=excluded.name, vendor=excluded.vendor, base_url=excluded.base_url,
            api_key=excluded.api_key, chat_model=excluded.chat_model, vision_model=excluded.vision_model,
            temperature=excluded.temperature, reasoning_effort=excluded.reasoning_effort,
            timeout_secs=excluded.timeout_secs, extra_headers_json=excluded.extra_headers_json,
            notes=excluded.notes, updated_at=excluded.updated_at",
        params![
            provider.id,
            provider.name,
            provider.vendor,
            provider.base_url,
            provider.api_key,
            provider.chat_model,
            provider.vision_model,
            provider.temperature,
            provider.reasoning_effort,
            provider.timeout_secs,
            headers_json,
            provider.notes,
            ts,
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(AiProviderProfile { updated_at: ts, ..provider })
}

#[tauri::command]
pub fn upsert_provider(
    state: State<DbState>,
    provider: AiProviderProfile,
) -> Result<AiProviderProfile, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    save_provider_row(&conn, provider)
}

#[tauri::command]
pub fn delete_provider(state: State<DbState>, id: String) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM ai_providers WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_settings(state: State<DbState>) -> Result<HashMap<String, String>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    query_settings(&conn)
}

#[tauri::command]
pub fn save_settings(
    state: State<DbState>,
    settings: HashMap<String, String>,
) -> Result<HashMap<String, String>, String> {
    let mut conn = state.0.lock().map_err(|e| e.to_string())?;
    let ts = now_iso();
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    for (k, v) in &settings {
        tx.execute(
            "INSERT INTO app_settings (key, value, updated_at) VALUES (?1,?2,?3)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            params![k, v, ts],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    query_settings(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn case_review_updates_terms_and_keeps_auto_conclusion() {
        let conn = init_database(Path::new(":memory:")).expect("init");
        conn.execute(
            "INSERT INTO underwriting_cases (
                case_no, session_id, task_id, customer_name, customer_phone_masked,
                product_name, product_code, product_type, auto_conclusion, final_conclusion,
                facts_summary, facts_json, exclusion_parts, extra_rate_info, disclaimer,
                created_at, updated_at
            ) VALUES ('UW-1','S','T','李某某','-','P','HEALTH-001','健康险','除外责任','除外责任',
                '-','{}','脂肪肝及其并发症','加费比例: 15%','-','2026-12-10','2026-12-10')",
            [],
        )
        .expect("insert");
        let id = conn.last_insert_rowid();

        // 与前端 invoke 传入的 camelCase 字段保持一致
        let mut review: CaseReviewUpdate = serde_json::from_value(serde_json::json!({
            "caseId": id,
            "reviewStatus": "人工调整",
            "finalConclusion": "延期承保",
            "exclusionParts": "-",
            "extraRateInfo": "-",
            "deferMonthsInfo": "6个月",
            "reviewerName": "张核保员",
            "reviewNote": "复查后再议",
            "workOrderNo": "WO-1",
            "transferToHuman": true
        }))
        .expect("deserialize");
        apply_case_review(&conn, &review).expect("update");

        let saved = query_cases(&conn).expect("query").remove(0);
        assert_eq!(saved.auto_conclusion, "除外责任");
        assert_eq!(saved.final_conclusion, "延期承保");
        assert_eq!(saved.exclusion_parts, "-");
        assert_eq!(saved.extra_rate_info, "-");
        assert_eq!(saved.defer_months_info, "6个月");
        assert_eq!(saved.review_status, "人工调整");
        assert_eq!(saved.work_order_no, "WO-1");
        assert!(saved.transfer_to_human);

        review.case_id = id + 1;
        assert!(apply_case_review(&conn, &review).is_err());
    }

    #[test]
    fn migrate_legacy_ai_providers_allows_null_temperature_and_reasoning_effort() {
        let conn = Connection::open_in_memory().expect("open");
        conn.execute_batch(
            "CREATE TABLE ai_providers (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                vendor TEXT NOT NULL,
                base_url TEXT NOT NULL,
                api_key TEXT NOT NULL DEFAULT '',
                chat_model TEXT NOT NULL,
                vision_model TEXT NOT NULL DEFAULT '',
                temperature REAL NOT NULL DEFAULT 0.2,
                timeout_secs INTEGER NOT NULL DEFAULT 45,
                extra_headers_json TEXT NOT NULL DEFAULT '{}',
                notes TEXT NOT NULL DEFAULT '',
                updated_at TEXT NOT NULL
            );
            INSERT INTO ai_providers VALUES (
                'legacy-1','旧网关','Custom','https://example.com/v1','sk-test','gpt-4o','',0.2,45,'{}','old','2026-12-10'
            );",
        )
        .expect("seed legacy");

        migrate_ai_providers_schema(&conn).expect("migrate");
        let list = query_providers(&conn).expect("query");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].api_key, "sk-test");
        assert_eq!(list[0].temperature, Some(0.2));
        assert_eq!(list[0].reasoning_effort, "");

        let updated = AiProviderProfile {
            temperature: None,
            reasoning_effort: "low".to_string(),
            ..list[0].clone()
        };
        save_provider_row(&conn, updated).expect("save null temp");
        let reloaded = query_providers(&conn).expect("reload");
        assert_eq!(reloaded[0].temperature, None);
        assert_eq!(reloaded[0].reasoning_effort, "low");
    }

    #[test]
    fn sync_disease_trees_upgrades_legacy_sources_and_adds_extra_trees() {
        let conn = Connection::open_in_memory().expect("open");
        conn.execute_batch(
            "CREATE TABLE disease_trees (
                disease_id TEXT PRIMARY KEY,
                category TEXT NOT NULL,
                name TEXT NOT NULL,
                english_name TEXT NOT NULL DEFAULT '',
                payload_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT INTO disease_trees VALUES (
                'DT-01', '呼吸系统疾病', '支气管扩张', 'Bronchiectasis',
                '{\"disease_id\":\"DT-01\",\"authority_source\":\"旧版错误指南名\"}',
                '2026-12-10 00:00:00'
            );",
        )
        .expect("seed legacy tree");

        sync_seed_diseases(&conn, SEED_DISEASES_JSON, "disease_trees.json").expect("sync base");
        sync_seed_diseases(&conn, SEED_EXTRA_DISEASES_JSON, "disease_trees_extra.json")
            .expect("sync extra");

        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM disease_trees", [], |r| r.get(0))
            .expect("count");
        assert_eq!(count, 21);

        let payload_str: String = conn
            .query_row(
                "SELECT payload_json FROM disease_trees WHERE disease_id = 'DT-01'",
                [],
                |r| r.get(0),
            )
            .expect("query DT-01");
        let payload: Value = serde_json::from_str(&payload_str).expect("parse json");
        assert_eq!(
            payload["authority_source"].as_str().unwrap_or(""),
            "中华医学会呼吸病学分会感染学组等《中国成人支气管扩张症诊断与治疗专家共识》，中华结核和呼吸杂志 2021年44卷4期"
        );
    }
}
