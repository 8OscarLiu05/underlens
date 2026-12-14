mod ai_proxy;
mod db;

use std::sync::Mutex;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let app_data_dir = app
                .path()
                .app_local_data_dir()
                .map_err(|e| format!("无法获取应用数据目录: {e}"))?;
            std::fs::create_dir_all(&app_data_dir)
                .map_err(|e| format!("无法创建应用数据目录: {e}"))?;

            let db_path = app_data_dir.join("underlens.db");
            let conn = db::init_database(&db_path)
                .map_err(|e| format!("初始化 SQLite 失败: {e}"))?;
            app.manage(db::DbState(Mutex::new(conn)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            db::db_bootstrap,
            db::list_products,
            db::upsert_product,
            db::delete_product,
            db::list_rules,
            db::upsert_rule,
            db::toggle_rule,
            db::delete_rule,
            db::replace_all_rules,
            db::import_rules_merge,
            db::reset_rules_to_seed,
            db::list_sessions,
            db::upsert_session,
            db::list_messages,
            db::append_message,
            db::list_cases,
            db::create_case,
            db::update_case_review,
            db::delete_case,
            db::list_providers,
            db::upsert_provider,
            db::delete_provider,
            db::get_settings,
            db::save_settings,
            ai_proxy::ai_chat_completion,
            ai_proxy::ai_list_models,
            ai_proxy::ai_ping_provider,
        ])
        .run(tauri::generate_context!())
        .expect("运行核镜 UnderLens 桌面端时发生致命错误");
}
