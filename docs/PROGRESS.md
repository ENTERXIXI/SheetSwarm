# SheetSwarm 里程碑进度与验收记录（PROGRESS）

> 本文档随里程碑推进持续更新；历史验收记录仅追加不删除。

## 当前总览
- **项目代号**：SheetSwarm · AI 多光标智能表格看板
- **当前里程碑**：M1（已完成交付与全量校验，待云端架构师审查后进入 M2）
- **最新更新日期**：2026-12-23

---

## 里程碑状态追踪

| 里程碑 | 目标范围 | 状态 | 备注 |
| --- | --- | --- | --- |
| **M0** | 仓库协作底座 + `docs/SPEC.md` + 极简工程脚手架 + GitHub Pages CI + 冒烟单测 | ✅ 已审查通过 | 审查提出的 3 项小修已在 M1 同步落地 |
| **M1** | 三层叠放视觉框架 + 60fps `swarm-canvas.ts` 事件驱动光标引擎 + 预设数据首屏炫技演出 | 🟡 待审查（已完成实现与校验） | 严守边界，未越界实现 M2 解析器/Worker 或 M3 ExcelJS 导出 |
| **M2** | L1 通用解析（CSV/XLSX/剪贴板/GB18030/清洗留痕）+ L2 确定性统计 + Web Worker + 核心单测 | ⬜ 未开始 | 待 M1 审查通过后启动 |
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
- [x] 云端架构师审查通过（M0 Commit: `1cb9b1c`）

---

## M1 交付清单与验收记录

- [x] 落实 M0 审查 3 项小修：`.gitignore` 追加隐私样本忽略规则、`index.html` 增加 `viewport-fit=cover`、新增 `tests/core-boundary.test.ts` 自动化守卫核心边界与按需导入红线
- [x] 增量扩展 `src/core/types.ts`（`DashboardAct`、`ChartDataset` 强类型联合体、`PresetId`/`PresetBundle` 及 `SwarmEvent`/`ChartSpec` 调度字段，100% 兼容 M0）
- [x] 实现纯 TS 确定性预设引擎 `src/core/presets.ts`（`ecommerce` 18×9 与 `personal-ledger` 18×6，所有指标、Act 2/Act 3 共 8 张图表及桑基边权均由 `table.rows` 确定性聚合，含清洗留痕与异动预警及三幕四类 `SwarmEvent`）
- [x] 新增 `tests/presets.test.ts` 验证双预设算术总计/均值、桑基边权守恒与三幕四类事件覆盖
- [x] 实现按需引入的 ECharts 5 渲染管理器 `src/engines/charts.ts`（可见性与非零尺寸门禁、`ResizeObserver` rAF 节流、2× 高清导图接口 `exportChartDataUrl`）
- [x] 实现顶层 60fps Retina 30 光标蜂群引擎 `src/engines/swarm-canvas.ts`（DPR ≤ 2、三次贝塞尔拖尾、角色胶囊、动态选区脉冲、零写死坐标 `resolveTargetRect`、完整播放控制与 `visibilitychange`/`prefers-reduced-motion` 保护）
- [x] 实现纯原生 TS 类表格工作台 UI（`src/ui/styles.css`、`src/ui/views.ts`、`src/ui/app.ts` 与 `src/main.ts`），支持 Ribbon 控制栏、`fx` 公式栏、三幕切换、炫技/极速双模式、桌面 2×2 网格与手机竖横屏无溢出适配
- [x] 增量更新 `docs/SPEC.md` 与 `docs/PROGRESS.md`，并通过 `npm run check` 与 `npm run build:singlefile` 全量校验
- [x] **M1 审查收口整改（`fix(m1)`）**：
  - `src/engines/swarm-canvas.ts`：新增 `drawRoundedRect` 兼容回退（`moveTo` + `arcTo`）并统一管理/清理 `finishTimer` 消除重播切模式清屏竞态
  - `src/ui/app.ts`：`DRAW_CHART` 支持竖屏超视口自动 `scrollIntoView`；极速模式改为仅即时渲染当前幕次图表、其余幕次切页按需渲染，并收尾写入 `=SWARM.READY(...)` 公式栏
  - `src/engines/charts.ts`：所有 6 类图表 Tooltip HTML 统一 `escapeHtml` 防 XSS；`ManagedChart` 追踪 `compact` 断点并在横竖屏/窄宽跨阈值时自动重绘；热力图标签增加白色描边提升深蓝高值可读性
  - `src/ui/styles.css`：`.app-shell` 改为 `height: 100vh; height: 100dvh;`（移除 `min-height: 100vh`）避免 iOS Safari 底部栏被顶出；双行粘性表头统一 `24px` 精确对齐
  - `src/core/presets.ts` & `tests/core-boundary.test.ts`：修正个人账单弹性消费占比数组公式为 `=SUM(SUMIF(C2:C19,{"餐饮美食","数码订阅","休闲娱乐"},E2:E19))/SUM(E2:E19)`，并新增 `src/**/*.ts` 禁止引入 `node:*` 内置模块守卫单测


