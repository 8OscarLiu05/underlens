# 核镜（UnderLens）— 智能预核保工作台

> 《保险运营程序设计与实践》模块 3 · Vibe Coding 实践项目（瑞泰人寿保险有限公司命题）  
> **当前阶段**：Milestone 1–3 前后台全业务闭环与 Milestone 3.5 全站视觉重构均已完成；**Milestone 4 核心开发、真 API Key 联调、Windows `.exe` 安装包构建及最终课程文档（`REQUIREMENT.md` / `DESIGN.md`）已全部完工**，仅余用户对 `.exe` 安装包的双击实机验收及导出 4 大险种 8 份 PDF 报告样本即可全套交付。

---

## 一、项目简介

本项目通过 Vibe Coding 构建一套面向**投保客户 / 销售伙伴（客户端）**与**核保师 / 核保员（核保后台）**的桌面级智能预核保工作台——**核镜（UnderLens）**（主交付形态为 Windows `.exe` 客户端，内部支持双端视图一键切换）：

- **客户 / 销售端**：产品险种选择 → 混合式多轮智能问询 → 体检报告 PDF/图片多模态解析 → 客户信息确认卡片 → 确定性规则引擎预判结论 → 医学科普卡（含权威出处）、所需资料清单及咨询单/销售名片打包导出。
- **核保后台端**：面向核保师的**无代码可视化规则库**（支持 AND/OR 双组条件编排、交互式条件自测、Excel 模板导入导出及 JSON 热替换），以及面向核保员的**全量留痕台账、会话审计回放、人工复核与 1:1 标准 17+4 核保结论 PDF 报告导出**。

核心工程原则：**AI 只负责自然语言理解、多模态信息抽取与交互引导；核保裁决权 100% 锁定在本地确定性规则引擎与可配置规则库中。**

---

## 二、真源文档导航

| 文档 | 状态 | 用途说明 |
| :--- | :--- | :--- |
| [docs/PROJECT_CHARTER.md](./docs/PROJECT_CHARTER.md) | **已定稿 (v1.1)** | **项目立项总纲与工程基线**（项目总体方案、课程资料映射、原型与报告契约、DSL 文法、脏数据审计与体检报告真值基准） |
| [docs/PLAN.md](./docs/PLAN.md) | **实时维护（交接入口）** | **当前状态、已拍板决策、里程碑拆解、环境踩坑与已知风险** |
| [docs/CHANGE_LOG.md](./docs/CHANGE_LOG.md) | **持续记录** | 规则脏数据清洗 88 条审计明细与各里程碑功能变更留痕 |
| [docs/REQUIREMENT.md](./docs/REQUIREMENT.md) | **已定稿 (v1.0)** | **需求规格说明书**（对应课程交付物②：业务痛点、角色流程、功能需求、核保口径、合规红线与验收矩阵） |
| [docs/DESIGN.md](./docs/DESIGN.md) | **已定稿 (v1.0)** | **系统设计文档**（对应课程交付物③：分层架构、8 表 SQLite DDL、27 个 IPC 契约、确定性引擎算法与 75 项测试验证报告） |

---

## 三、开发、检查与打包说明

本项目采用 **Tauri 2 (2.12.1) + React 19 + TypeScript + Tailwind CSS v4 + Rust (`rusqlite` bundled SQLite + `reqwest`)**。原始只读课程材料位于项目根目录的另外两个同级文件夹（见 `PROJECT_CHARTER.md §2.3`）。

```powershell
# 1. 安装前端依赖（本机请用 npm；若官方源慢可加 --registry=https://registry.npmmirror.com）
npm install

# 2. 浏览器热更新开发（纯前端快速调试 UI，数据暂存 localStorage）
npm run dev

# 3. 桌面端完整开发模式（含本地 Rust SQLite 与无 CORS AI 代理）
npm run tauri:dev

# 4. 完整质量门禁检查（提交前必跑）
npm run typecheck
npm test
npm run build
Set-Location src-tauri; cargo check; cargo test --lib; Set-Location ..

# 5. 重跑规则库脏数据清洗脚本（只读读取上级目录课程原始 Excel）
npm run clean:rules

# 6. 重新裁剪界面字体（仅在需要扩充字库时运行，依赖 fonttools 与 brotli）
python scripts/build_fonts.py

# 7. 打包 Windows 独立安装程序 (.exe)
npm run tauri:build
```

> **环境与安全提醒**：
> - `package.json` 的 `"tauri"` 脚本默认指向本机补丁版 Tauri CLI（`E:/devtools/tauri-cli-src/tauri-cli-2.12.1/target/release/cargo-tauri.exe`），用于规避 Windows 非开发者模式下的符号链接限制；在其他电脑开发时改为 `tauri` 即可。
> - 大模型 API Key 通过软件顶栏的模型接入入口配置（未接入时显示「离线演示中，接入模型」），仅保存在本机 SQLite（`%LOCALAPPDATA%\com.cufe.underlens\underlens.db`），严禁写入源码或提交至 Git 仓库。未配置 Key 时默认启用「离线演示兜底模式」。
