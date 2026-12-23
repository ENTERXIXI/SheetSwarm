# SheetSwarm 里程碑进度与验收记录（PROGRESS）

> 本文档随里程碑推进持续更新；历史验收记录仅追加不删除。

## 当前总览
- **项目代号**：SheetSwarm · AI 多光标智能表格看板
- **当前里程碑**：M0（已完成交付，待云端架构师审查后进入 M1）
- **最新更新日期**：2026-12-23

---

## 里程碑状态追踪

| 里程碑 | 目标范围 | 状态 | 备注 |
| --- | --- | --- | --- |
| **M0** | 仓库协作底座 + `docs/SPEC.md` + 极简工程脚手架 + GitHub Pages CI + 冒烟单测 | 🟡 待审查（已完成实现与校验） | 严守边界，未越界实现 M1 业务代码 |
| **M1** | 三层叠放视觉框架 + 60fps `swarm-canvas.ts` 事件驱动光标引擎 + 预设数据首屏炫技演出 | ⬜ 未开始 | 待 M0 审查通过后启动 |
| **M2** | L1 通用解析（CSV/XLSX/剪贴板/GB18030/清洗留痕）+ L2 确定性统计 + Web Worker + 核心单测 | ⬜ 未开始 | 依赖 M1 |
| **M3** | 炫技/极速双模式 + 微调抽屉 + 可选脱敏 AI 摘要 + 三页式带公式 `.xlsx` 导出 + 单文件构建 | ⬜ 未开始 | 依赖 M2 |

---

## M0 交付清单与验收记录

- [x] 建立 `.gitignore`（忽略依赖、双产物输出、日志、环境变量与本地凭证）
- [x] 建立 `AGENTS.md`（明确开工前置阅读、SPEC 增量修改、技术栈红线、`npm run check` 提交门禁、推送汇报格式与安全红线）
- [x] 写入完整版 `docs/SPEC.md`（SPEC v1.0）
- [x] 创建 `docs/PROGRESS.md` 记录进度
- [x] 初始化极简 Vite + TypeScript + Vitest 工程骨架（含 `package.json`、`tsconfig.json`、`vite.config.ts`、`index.html`、`public/manifest.webmanifest`、目录占位与核心契约 `src/core/types.ts`、`src/main.ts`）
- [x] 编写冒烟单测 `tests/smoke.test.ts`
- [x] 配置 `.github/workflows/deploy-pages.yml`（`main` 分支 push 时执行 `npm ci && npm run check` 并部署 `dist/` 至 GitHub Pages）
- [x] 运行 `npm run check`（`tsc --noEmit` + `vitest run` + `vite build`）全部通过
