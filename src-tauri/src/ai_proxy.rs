use reqwest::header::{HeaderMap, HeaderName, HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProxyRequest {
    pub base_url: String,
    pub api_key: String,
    pub payload: Value,
    pub timeout_secs: Option<u64>,
    pub extra_headers: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProxyResponse {
    pub ok: bool,
    pub status: u16,
    pub latency_ms: u128,
    pub body: Value,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiRemoteModel {
    pub id: String,
    pub owned_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiModelListResponse {
    pub ok: bool,
    pub status: u16,
    pub latency_ms: u128,
    pub models: Vec<AiRemoteModel>,
    pub error: Option<String>,
}

fn normalize_base_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if let Some(stripped) = trimmed.strip_suffix("/chat/completions") {
        stripped.trim_end_matches('/').to_string()
    } else if let Some(stripped) = trimmed.strip_suffix("/models") {
        stripped.trim_end_matches('/').to_string()
    } else {
        trimmed.to_string()
    }
}

fn normalize_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/chat/completions") {
        trimmed.to_string()
    } else {
        format!("{}/chat/completions", normalize_base_url(trimmed))
    }
}

fn normalize_models_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.ends_with("/models") {
        trimmed.to_string()
    } else {
        format!("{}/models", normalize_base_url(trimmed))
    }
}

fn normalize_bearer_token(api_key: &str) -> String {
    let mut token = api_key.trim().trim_matches('"').trim_matches('\'').trim();
    loop {
        let lower = token.to_ascii_lowercase();
        if lower.starts_with("bearer ") {
            token = token[7..].trim();
        } else {
            break;
        }
    }
    token.to_string()
}

fn build_headers(
    api_key: &str,
    extra: &Option<HashMap<String, String>>,
    include_json_content_type: bool,
) -> Result<HeaderMap, String> {
    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    if include_json_content_type {
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    }
    let token = normalize_bearer_token(api_key);
    if !token.is_empty() {
        let auth = format!("Bearer {token}");
        headers.insert(
            AUTHORIZATION,
            HeaderValue::from_str(&auth).map_err(|e| format!("无效 API Key 字符: {e}"))?,
        );
    }
    if let Some(map) = extra {
        for (k, v) in map {
            if k.trim().is_empty() {
                continue;
            }
            let name = HeaderName::from_bytes(k.trim().as_bytes())
                .map_err(|e| format!("无效请求头名称 {k}: {e}"))?;
            let val = HeaderValue::from_str(v.trim())
                .map_err(|e| format!("无效请求头值 {k}: {e}"))?;
            headers.insert(name, val);
        }
    }
    Ok(headers)
}

fn extract_models_from_value(body: &Value) -> Vec<AiRemoteModel> {
    let list = body["data"]
        .as_array()
        .or_else(|| body["models"].as_array())
        .or_else(|| body.as_array());

    let Some(items) = list else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut models = Vec::new();
    for item in items {
        let raw_id = item
            .as_str()
            .or_else(|| item["id"].as_str())
            .or_else(|| item["name"].as_str())
            .unwrap_or("")
            .trim();
        if raw_id.is_empty() || !seen.insert(raw_id.to_string()) {
            continue;
        }
        let owned_by = item["owned_by"]
            .as_str()
            .or_else(|| item["ownedBy"].as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        models.push(AiRemoteModel {
            id: raw_id.to_string(),
            owned_by,
        });
    }
    models.sort_by(|a, b| a.id.to_lowercase().cmp(&b.id.to_lowercase()));
    models
}

#[tauri::command]
pub async fn ai_chat_completion(request: AiProxyRequest) -> Result<AiProxyResponse, String> {
    let url = normalize_completions_url(&request.base_url);
    let timeout = Duration::from_secs(request.timeout_secs.unwrap_or(45).clamp(5, 180));
    let headers = build_headers(&request.api_key, &request.extra_headers, true)?;

    let client = reqwest::Client::builder()
        .timeout(timeout)
        .build()
        .map_err(|e| format!("构建 HTTP 客户端失败: {e}"))?;

    let start = Instant::now();
    let resp = client
        .post(&url)
        .headers(headers)
        .json(&request.payload)
        .send()
        .await;

    let latency_ms = start.elapsed().as_millis();

    match resp {
        Ok(r) => {
            let status = r.status().as_u16();
            let ok = r.status().is_success();
            let raw_text = r.text().await.unwrap_or_default();
            let body: Value = serde_json::from_str(&raw_text)
                .unwrap_or_else(|_| json!({ "rawText": raw_text }));
            let error = if ok {
                None
            } else {
                Some(
                    body["error"]["message"]
                        .as_str()
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| {
                            format!(
                                "HTTP {status}: {}",
                                raw_text.chars().take(240).collect::<String>()
                            )
                        }),
                )
            };
            Ok(AiProxyResponse {
                ok,
                status,
                latency_ms,
                body,
                error,
            })
        }
        Err(e) => Ok(AiProxyResponse {
            ok: false,
            status: 0,
            latency_ms,
            body: Value::Null,
            error: Some(format!("网络请求失败: {e}")),
        }),
    }
}

#[tauri::command]
pub async fn ai_list_models(
    base_url: String,
    api_key: String,
    extra_headers: Option<HashMap<String, String>>,
) -> Result<AiModelListResponse, String> {
    let url = normalize_models_url(&base_url);
    let headers = build_headers(&api_key, &extra_headers, false)?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("构建 HTTP 客户端失败: {e}"))?;

    let start = Instant::now();
    let resp = client.get(&url).headers(headers).send().await;
    let latency_ms = start.elapsed().as_millis();

    match resp {
        Ok(r) => {
            let status = r.status().as_u16();
            let ok = r.status().is_success();
            let raw_text = r.text().await.unwrap_or_default();
            let body: Value = serde_json::from_str(&raw_text)
                .unwrap_or_else(|_| json!({ "rawText": raw_text }));
            if !ok {
                let err = body["error"]["message"]
                    .as_str()
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| {
                        format!(
                            "HTTP {status}: {}",
                            raw_text.chars().take(240).collect::<String>()
                        )
                    });
                return Ok(AiModelListResponse {
                    ok: false,
                    status,
                    latency_ms,
                    models: Vec::new(),
                    error: Some(err),
                });
            }
            let models = extract_models_from_value(&body);
            if models.is_empty() {
                return Ok(AiModelListResponse {
                    ok: false,
                    status,
                    latency_ms,
                    models,
                    error: Some("接口返回成功，但未解析到任何可用模型 ID，仍可手动填写".to_string()),
                });
            }
            Ok(AiModelListResponse {
                ok: true,
                status,
                latency_ms,
                models,
                error: None,
            })
        }
        Err(e) => Ok(AiModelListResponse {
            ok: false,
            status: 0,
            latency_ms,
            models: Vec::new(),
            error: Some(format!("拉取模型列表失败: {e}")),
        }),
    }
}

#[tauri::command]
pub async fn ai_ping_provider(
    base_url: String,
    api_key: String,
    model: String,
    reasoning_effort: Option<String>,
    extra_headers: Option<HashMap<String, String>>,
) -> Result<AiProxyResponse, String> {
    // 不强塞 temperature 或过小的 max_tokens，避免推理/思考模型直接报 HTTP 400 或配额耗尽
    let mut payload = json!({
        "model": model,
        "messages": [
            { "role": "user", "content": "Reply with OK" }
        ]
    });
    if let Some(effort) = reasoning_effort.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        payload["reasoning_effort"] = Value::String(effort);
    }
    ai_chat_completion(AiProxyRequest {
        base_url,
        api_key,
        payload,
        timeout_secs: Some(25),
        extra_headers,
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_models_and_completions_urls() {
        assert_eq!(
            normalize_models_url("https://api.deepseek.com/v1/"),
            "https://api.deepseek.com/v1/models"
        );
        assert_eq!(
            normalize_models_url("https://example.com/v1/chat/completions"),
            "https://example.com/v1/models"
        );
        assert_eq!(
            normalize_completions_url("https://example.com/v1/models"),
            "https://example.com/v1/chat/completions"
        );
    }

    #[test]
    fn extracts_and_deduplicates_models_from_openai_payload() {
        let payload = json!({
            "object": "list",
            "data": [
                { "id": "qwen-vl-max", "owned_by": "aliyun" },
                { "id": "deepseek-chat", "owned_by": "deepseek" },
                { "id": "deepseek-chat", "owned_by": "deepseek" },
                { "id": "  " }
            ]
        });
        let models = extract_models_from_value(&payload);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].id, "deepseek-chat");
        assert_eq!(models[0].owned_by.as_deref(), Some("deepseek"));
        assert_eq!(models[1].id, "qwen-vl-max");
    }

    #[test]
    fn normalizes_bearer_prefix_without_duplicating() {
        assert_eq!(normalize_bearer_token("  Bearer cc_api_123  "), "cc_api_123");
        assert_eq!(normalize_bearer_token("\"bearer sk-abc\""), "sk-abc");
        assert_eq!(normalize_bearer_token("sk-plain"), "sk-plain");
    }
}
