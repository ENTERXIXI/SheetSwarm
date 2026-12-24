# SheetSwarm 里程碑进度与验收记录（PROGRESS）

> 本文档随里程碑推进持续更新；历史验收记录仅追加不删除。

## 当前总览
- **项目代号**：SheetSwarm · AI 多光标智能表格看板
- **当前里程碑**：M6（对齐原参考视频的真实感视觉演出升级——极简无拖尾微指针 + Act 1 斜波浪一列一光标垂直逐格下落 + Act 2/3 ECharts 渐进生长且针尖贴合前沿，已完成实现与校验，待云端架构师审查）
- **最新更新日期**：2026-12-24

---

## 里程碑状态追踪

| 里程碑 | 目标范围 | 状态 | 备注 |
| --- | --- | --- | --- |
| **M0** | 仓库协作底座 + `docs/SPEC.md` + 极简工程脚手架 + GitHub Pages CI + 冒烟单测 | ✅ 已审查通过 | 审查提出的 3 项小修已在 M1 同步落地 |
| **M1** | 三层叠放视觉框架 + 60fps `swarm-canvas.ts` 事件驱动光标引擎 + 预设数据首屏炫技演出 | ✅ 已审查通过 | 收口 Commit `077a819` 已通过云端架构师审查 |
| **M2** | L1 通用解析（CSV/XLSX/剪贴板/GB18030/清洗留痕）+ L2 确定性统计与 2 列降级 + Web Worker + 导入交互与核心单测 | ✅ 已审查通过 | Commit `bea44a1` 已通过审查；3 项精度与 UX 收口已在 M3 同步落地 |
| **M3** | M2 精度收口 + 口径微调抽屉 + 可选脱敏 AI 洞察 + 三页式带真公式 `.xlsx` / 高清 PNG / 离线 HTML 交付 | ✅ 已审查通过 | 收口 Commit `90fd9e1` 已通过终审，V1 正式验收 |
| **M4** | 真实感循序渐进多光标演出重构（8 工位任务绑定 + 逐格填数 + 下拉选列算公式 + 拖拽画图框 + `0.5x` 慢放） | ✅ 已审查通过 | Commit `ef5923a` 已通过审查；3 项真机动画与窄屏细节已在 M5 同步收口 |
| **M5** | M4 真机收口 + 多文件 / 多 Sheet `.xlsx` 批量原子导入 + 纯 TS 纵向合并（Append）与跨表关联（Left Join）融合中心 | ✅ 已审查通过 | 收口 Commit `dcaefc6` 已通过审查 |
| **M5.1** | 多文件导入默认自动并入联合分析 + Safari/三端 `.xlsx` 动态模块加载 Worker 主线程回退与版本缓存过期提示 | ✅ 已审查通过 | Commit `d3fcff7` 已通过云端架构师审查 |
| **M6** | 极简无拖尾微指针 + Act 1 斜波浪一列一光标垂直逐格下落 + Act 2/3 ECharts 渐进生长且针尖贴合前沿 | 🟡 待审查（已完成实现与校验） | 零新增依赖、`exceljs` 保持纯懒加载独立 chunk、全量 11 个测试文件与双模式构建校验通过 |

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
- [x] 云端架构师审查通过（M1 收口 Commit: `077a819`）

---

## M2 交付清单与验收记录

- [x] 增量扩展 `src/core/types.ts`（`IngestWarning`、`IngestResult`、`ComputeWorkerRequest`、`ComputeWorkerResponse`），100% 兼容 M0/M1
- [x] 实现 L1 通用文本与脏数据清洗引擎 `src/core/adapter.ts`（UTF-8 BOM / GB18030 自动转码、纯原生 RFC 4180 解析器自动探测 `,`/`\t`/`;`、顶部账单说明行与合并标题横幅跳过 `header_skip`、重复/空列名处理、末尾汇总行剥离、列主导类型判定与币种/百分比/日期/空白清洗留痕）
- [x] 实现 L1 `.xlsx` 懒加载读取器 `src/core/xlsx-io.ts`（仅函数内动态 `await import('exceljs')`、选取有效单元格最多非隐藏工作表、展平合并单元格、兼容公式 `.result`/富文本/日期单元格）
- [x] 实现 L2 自动字段画像、确定性聚合与 2 列降级引擎 `src/core/profiler.ts`（避开 ID/序号列、带 Excel 公式 KPI、标准多维 Act 2/Act 3 图表、跨层防环且边权 100% 守恒桑基图、2 列优雅降级零 `NaN`、$|x-\mu|>2\sigma$ 与 $<-10\%$ 异动归因、三幕 `SwarmEvent` 编排且 `CLEAN_CELL` 抽样上限 8 条）
- [x] 实现 Web Worker 后台计算与单文件降级链路 `src/worker/`（`compute.worker.ts`、`pipeline.ts`、`client.ts`、`spawn-worker.ts` / `spawn-worker.singlefile.ts`），配置 `vite.config.ts` ES Worker 与 `singlefile` 零外部资产构建，内置递增 `requestId` 丢弃过期并发请求
- [x] 完成 UI 导入入口与大表保护（`src/ui/views.ts`、`src/ui/styles.css`、`src/ui/app.ts`）：Ribbon「导入表格」按钮、全窗口 Drag & Drop 蒙层、全局 `Ctrl/Cmd+V` 剪贴板监听（输入框内放行）、20MB 文件上限、可关闭提示条、2 列降级自适应网格、Act 1 超 200 行大表 DOM 保护、以及 `prefers-reduced-motion` 自动同步 `setInstantReadyFormula()`
- [x] 新增 3 份彻底脱敏测试样本（`tests/fixtures/dirty-ledger-gbk.csv` 真实 GB18030 编码、`ecommerce-dirty.csv`、`minimal-2col.csv`）及全面 Vitest 单测（`tests/adapter.test.ts`、`tests/profiler.test.ts`、`tests/xlsx-io.test.ts`、`tests/worker-client.test.ts`）
- [x] 云端架构师审查通过（M2 Commit: `bea44a1`）

---

## M3 交付清单与验收记录

- [x] **M2 审查 3 项精度与 UX 收口**：
  - `src/core/adapter.ts`：`inferColumnType` 增加无 `%` 纯数字 `>= 80%` 满足 $|v| \le 2$ 校验，防止整型折扣/评分（如 `85`）误判为 `percent`
  - `src/core/profiler.ts`：整型缩放升级为 `10000`（`toScaledInt`/`fromScaledInt`）消除 3~4 位小数误差；`percent` 图表指标输出 `round2(v * 100)` 配合 `%` 单位；混合正负号双向流水在环图/树图/桑基图中自动按绝对值聚合并在 `subtitle` 标注「含双向正负流水，按绝对规模聚合」；自由文本备注/说明列（`NOTE_HEADER_RE`）不再被自动选为默认分类维度
  - `src/worker/client.ts` & `src/ui/app.ts`：暴露 `isUsingWorker()`、主线程回退改为动态 `await import('./pipeline')`、导入失败 `catch` 恢复 `fxBar` 为 `READY` 公式、按 Worker 状态展示「后台 Worker 计算」/「本地异步计算」、并监听 `window.blur` 防拖拽蒙层卡死
- [x] **核心类型与口径微调重算**：扩展 `src/core/types.ts`（`ProfileOverrides`、`SanitizedBusinessDigest`、`AiEndpointConfig`、`InsightItem`、`ExportedChartImage`、`WorkbookExportPayload`），`buildDashboardFromTable(table, overrides?)` 支持指定主/次指标与维度并具备非法 key 安全回退
- [x] **脱敏 AI 洞察引擎**（`src/core/ai-client.ts`，纯 TS 无 DOM）：实现严格不读取 `table.rows` 的 `buildSanitizedDigest()`、零 Key 的 3 条确定性中文洞察 `buildLocalDeterministicInsights()`，以及支持 SSE 流式拼接、普通 JSON 兼容、中止信号与本地 Ollama `OLLAMA_ORIGINS="*"` 提示的 `streamBusinessInsights()`
- [x] **多形态离线交付引擎**：
  - `src/engines/charts.ts`：新增 `exportAllChartsOffscreen()` 固定 `760×420` 离屏 2x PNG 导图并即时 `dispose()` 清理 DOM
  - `src/core/xlsx-io.ts`：新增懒加载 ExcelJS 三页式导出 `exportWorkbookToXlsx()`（`01_清洗后明细` 冻结首行/自动筛选/防公式注入/高亮、`02_智能汇总分析` 跨表 `SUM` KPI 与 Top 30 `SUMIF`/`COUNTIF`/占比/底部 `SUM` 总计及双引号转义、`03_可视化看板` 洞察摘要与 2 列高清图）
  - `src/core/html-snapshot.ts`：实现严格 `escapeHtml` 防 XSS、零外链的单文件离线 HTML 报告生成器
  - `src/engines/png-exporter.ts`：使用原生 Canvas 2D 零依赖合成高质感 2x 长图 PNG `Blob`
- [x] **UI 全链路交互联调**（`src/ui/views.ts`、`src/ui/styles.css`、`src/ui/app.ts`）：Ribbon 新增「口径微调」滑出抽屉、「AI 洞察」弹窗（本地摘要 + 折叠配置区 + DeepSeek/OpenAI/Ollama 预设 + 显式 `localStorage` 记忆与清除密钥 + 流式输出与中止）、「导出交付」三项一键下载下拉菜单（状态进度胶囊 + `setTimeout(..., 1000)` 释放 Object URL），切预设/导入新表自动重置口径与 AI 缓存
- [x] **全量 Vitest 单测覆盖**：补齐 `tests/adapter.test.ts`、`tests/profiler.test.ts`、`tests/xlsx-io.test.ts`、`tests/worker-client.test.ts`，新增 `tests/ai-client.test.ts` 与 `tests/html-snapshot.test.ts`（9 个测试文件共 33 项单测全部通过，含 `tests/core-boundary.test.ts` 架构红线守卫）
- [x] 增量更新 `docs/SPEC.md` 与 `docs/PROGRESS.md`，并通过 `npm run check` 与 `npm run build:singlefile` 双产物校验
- [x] **M3 发布前收口整改（`fix(m3)`）**：
  - `src/engines/png-exporter.ts`：新增 `truncateTextToWidth()` 防止横幅标题（预留徽章宽度）/元数据/KPI/图表标题溢出，并将最终画布总像素钳制在 `<= 14_000_000`（超长图平滑降档 `pixelRatio`），规避 iOS Safari 16.7M 像素上限
  - `src/ui/styles.css`：手机窄屏（`max-width: 767px`）将 `.export-menu` 调整为底部视口安全 `fixed` 弹层，消除 390px 屏幕右侧裁切
  - `src/ui/app.ts` & `src/core/ai-client.ts`：AI 流式回调与异常处理增加 `activeAiAbort !== controller` 竞态防卫；非 SSE 流式读取新增 `< 65536` 字符 `rawFallback` 缓冲，兼容无 `application/json` 响应头的多行 JSON 代理
  - `src/core/presets.ts`：为 `ecommerce` 与 `personal-ledger` 预设补齐 `resolvedMapping`，首屏打开「口径微调」抽屉直接回显生效列
  - `src/core/xlsx-io.ts` & `tests/xlsx-io.test.ts`：Sheet 1 表头同步执行 `sanitizeExcelTextCell` 防注入；`SUMIF`/`COUNTIF` 条件新增 `~`/`*`/`?` 通配符转义；超 30 类目底部行标为 `Top 30 合计` 并防卫空汇总表公式引用，补齐单测断言
- [x] 云端架构师终审通过（M3 收口 Commit: `90fd9e1`，V1 正式验收）

---

## M4 交付清单与验收记录

- [x] **核心协议与填数波次扩展**（`src/core/types.ts`、`src/core/presets.ts`、`src/core/profiler.ts`）：新增 `FILL_CELL` / `FillCellEvent` 与 `CalcMetricEvent.columnKey`；`buildSwarmEvents()` 在 `CLEAN_CELL` 前生成前 12 行 6~10 条渐进填数事件及超限 `revealAllRemaining` 收尾，并适度放缓各阶段默认时长（`380/620/760/760/920ms`）
- [x] **真实感多光标引擎重构**（`src/engines/swarm-canvas.ts`）：彻底移除 `assignAmbientPath()` 与 30 只漫游假光标，升级为 8 只具名角色工位 + 独立 `opacity` 淡入淡出 + 阶段有序/端别适配并发调度器，实现逐格填数、绿色扫描清洗、蓝色 Excel 列下拉选区点亮 KPI、对角线拖拽画图表框（四角手柄 + 实时像素尺寸微标），拖尾收紧至 `MAX_TRAIL_POINTS = 7` 并扩展 `0.5x` 慢放
- [x] **渐进填数 UI 与 `0.5x` 联动**（`src/ui/views.ts`、`src/ui/styles.css`、`src/ui/app.ts`）：Ribbon 新增 `0.5x` 倍速与「多智能体协同表格看板」徽章；支持 `.cell-unfilled` 骨架逐行写入与 `.cell-just-filled` 柔和淡入，`.chart-card.is-pending` 转为清爽虚线网格槽，接入 `resolveSecondaryRect` 并在极速模式/`prefers-reduced-motion`/跳幕时确定性补齐全部可见行
- [x] **单测与文档校验**：补齐 `tests/presets.test.ts` 与 `tests/profiler.test.ts` 对 `FILL_CELL`、`revealAllRemaining`、`CALC_METRIC.columnKey` 与 `Act 1 → 2 → 3` 单调序断言，增量更新 `docs/SPEC.md` 与 `docs/PROGRESS.md`，并通过 `npm run check` 与 `npm run build:singlefile`
- [x] 云端架构师审查通过（M4 Commit: `ef5923a`，真机细节收口已在 M5 同步落地）

---

## M5 交付清单与验收记录

- [x] **M4 真机动画与窄屏细节收口**：
  - `src/engines/swarm-canvas.ts`：`DRAW_CHART` 实时尺寸微标 `bx` 下限钳制 `Math.max(boxX + 4, ...)` 防起拖左溢；`completePlayback()` 清屏延时改为 `Math.ceil(380 / this.speed)` 保证 `0.5x` 慢放淡出完整
  - `src/ui/app.ts`：`scheduledCleanKeys` 提升为闭包级 `Set<string>` 实现 `revealRowInTable()` $O(1)$ 查询；`scrollCellIntoSheetView(el, verticalOnly)` 在 `< 768px` 窄屏对 `FILL_CELL` 优先定位当前横向视口单元格并仅做垂直滚动；`resolveSecondaryRect()` 在指标列全部在横向视口外时先对齐居中再测量列选区矩形
- [x] **核心类型与多 Sheet `.xlsx` 扩展**（`src/core/types.ts`、`src/core/xlsx-io.ts`）：新增 `WorkspaceTableItem`、`TableAppendResult`、`JoinCandidate`、`TableJoinResult`、`BatchFileInput`、`BatchIngestSheetResult` 与 `batch-inputs` Worker 协议；新增懒加载 `parseXlsxAllSheets()` 提取全部非隐藏非空有效工作表（保留原 `parseXlsxBuffer()` 不变）
- [x] **多表融合纯 TS 引擎**（`src/core/multi-table.ts`）：实现 `computeSchemaOverlap()`、`appendTables()`（列并集、安全类型合并、`来源表` 列冲突处理、非 `header_skip` `auditLogs` 行偏移与列键重映射）、`suggestJoinCandidates()`（Top 5 高置信度候选对）与 `joinTables()`（严格保左表行数 Left Join、空键忽略、右表重复键防金额翻倍保护、冲突列名去重）
- [x] **Worker 原子批量管线**（`src/worker/pipeline.ts`、`src/worker/compute.worker.ts`、`src/worker/client.ts`）：新增 `executeBatchIngest()` 与 `ComputeClient.parseBatchInputs()`，单 `requestId` 原子批量解析、单文件异常隔离、支持 `singlefile` 主线程异步回退
- [x] **多表工作区与融合中心 UI**（`src/ui/views.ts`、`src/ui/styles.css`、`src/ui/app.ts`）：支持多文件选择与拖拽（单文件 ≤ 20MB、单次总计 ≤ 50MB、工作区上限 12 张表）、高重合度 ≥ 0.6 一键纵向合并快捷按钮、Ribbon「多表融合」徽章与全响应式工作区/Append/Left Join 弹窗，结果表无缝衔接演出/口径微调/脱敏 AI/三页式导出
- [x] **单测与双产物校验**：新增 `tests/multi-table.test.ts`，扩展 `tests/xlsx-io.test.ts` 与 `tests/worker-client.test.ts`，确认 `tests/core-boundary.test.ts` 与全部单测通过，增量更新 `docs/SPEC.md` 与 `docs/PROGRESS.md`，通过 `npm run check` 与 `npm run build:singlefile`
- [x] **M5 审查收口整改（`fix(m5)`）**：
  - `src/ui/styles.css`：将 `@media (max-width: 767px)` 中的 `.fusion-modal` / `.fusion-two-col` / `.fusion-section-head` / `.fusion-pane-foot` / `.fusion-list-actions` 移动至 M5 基础桌面样式之后的末尾媒体查询块，恢复手机端底部弹层与单列堆叠排版
  - `src/core/multi-table.ts` & `tests/multi-table.test.ts`：`appendTables()` 将全空子表列在类型合并阶段视为 `'unknown'`，避免把其他子表数值/币种/日期列误降级为 `'string'` 或误报 `APPEND_TYPE_COERCED`；提前构建 `colByKey` Map 消除内层 `columns.find(...)` 循环，并补齐正反序回归单测
  - `src/ui/app.ts`：`runAppendOperation()` / `runJoinOperation()` 改为先入工作区并同步去重名 `sourceName` 再调用 `buildDashboardFromTable()`；`ingestFiles()` 在多表融合弹窗打开态（`fusionOpen === true`）追加导入时仅写入工作区、刷新 `syncFusionUi(true)` 与顶部状态栏，不打断弹窗也不在背后抢播动画
- [x] 云端架构师审查通过（M5 收口 Commit: `dcaefc6`）

---

## M5.1 交付清单与验收记录

- [x] **纯 TS 自动融合决策（`src/core/types.ts`、`src/core/multi-table.ts`）**：新增 `AutoFusionPlan` 与 `planAutoFusion()`（`< 2` 表返回 `'none'`；列重合度 `>= 0.45` 返回 `'append'`；按行数降序主从表调用 `suggestJoinCandidates()` 命中 `overlapRate >= 0.5 && score >= 0.55` 返回 `'join'`；否则 `'none'`）
- [x] **`.xlsx` 动态模块加载加固（`src/worker/client.ts`、`src/main.ts`、`src/ui/app.ts`）**：
  - `ComputeClient` 导出 `isModuleLoadError()` 并在 Worker 报错或 `batchResult.failedFiles` 命中 Safari/Chrome/Firefox 动态模块导入错误时自动禁用 Worker 并在主线程重试一次；
  - `src/main.ts` 注册 `vite:preloadError` 监听配合 `sessionStorage` 60s 冷却防旧缓存崩坏；
  - `src/ui/app.ts` 针对主线程重试后仍命中的模块加载失败展示清晰中文缓存过期提示与「立即刷新页面」快捷按钮
- [x] **多文件导入默认自动并入联合分析（`src/ui/views.ts`、`src/ui/styles.css`、`src/ui/app.ts`）**：
  - 多表融合中心工作区清单上方新增「导入多文件 / 多 Sheet 时自动并入联合分析」开关（默认开启），同步更新顶部 Ribbon 导入提示；
  - 常规多选导入与连续分次导入均自动基于原始 `imported` 表调用 `planAutoFusion()`，原地更新/创建 `autoMergedWorkspaceId` 联合总表立即激活分析（零二次套娃重复累加），并同步维护删表/清空工作区时的状态清理
- [x] **单元测试与双模式构建校验**：补齐 `tests/multi-table.test.ts`（`planAutoFusion` 三分支覆盖）与 `tests/worker-client.test.ts`（三端报错识别与模拟 Safari Worker 失败自动主线程重试），增量更新 `docs/SPEC.md` 11.5 小节与 `docs/PROGRESS.md`，通过 `npm run check` 与 `npm run build:singlefile`
- [x] 云端架构师审查通过（M5.1 Commit: `d3fcff7`）

---

## M6 交付清单与验收记录

- [x] **核心渐进切片契约与纯 TS 切片引擎（`src/core/types.ts`、`src/core/chart-progression.ts`）**：
  - 增量补充 `PieSlice.isPlaceholder`、`TreemapNode.isPlaceholder`、`ChartAxisBounds`、`ChartFocusHint` 与 `ProgressiveChartFrame`（100% 向后兼容 M0~M5）；
  - 实现零 DOM、零 `NaN` 的 `sliceChartDatasetForProgress()`，完整覆盖 `line` / `bar`（垂直、堆叠与水平 Top 排行）/ `scatter` / `pie` / `heatmap`（严格 `(xi + yi, yi)` 对角斜波浪序）/ `treemap`（占位守恒）/ `sankey`（先 depth `0→1` 再 `1→2`），`progress >= 1` 无占位片无锁轴直出原数据集
- [x] **ECharts 渐进渲染与前沿像素坐标解析（`src/engines/charts.ts`）**：
  - 扩展 `buildLineOption` / `buildBarOption` / `buildScatterOption` 支持 `axisBounds` 锁定值轴；`buildPieOption` / `buildTreemapOption` 识别 `isPlaceholder` 为全透明无边框/无标签/无 Tooltip/禁 `emphasis`；
  - `ChartManager` 新增 `progressiveSteps` 缓存与 `renderChartProgressive()`，仅步进变化时轻快更新并安全解析 `focusHints` 为容器内像素坐标
- [x] **极简微指针、斜波浪列步进与针尖贴合生长（`src/engines/swarm-canvas.ts`）**：
  - 彻底移除拖尾与浮动汉字胶囊，升级为 `11.5px × 8.8px` 彩色三角微指针（`1.2px` 白描边 + 轻阴影）；
  - 实现 Act 1 斜波浪一列一光标垂直逐格下落（桌面最多 7 列、手机 `< 768px` 最多 3 列当前可视列，相邻列错开 2 行、`~85ms/格` 受倍速控制、落格闪现 1.5px 同色细框）；
  - 升级 Act 2/3 `DRAW_CHART`（默认 `1150ms`，桌面最多 2 并发、手机严格 1 串行）：`0%→12%` 极简虚线框切入（移除黑色尺寸微标）、`12%→92%` 低通阻尼紧贴新生图形前沿、`92%→100%` 锁定终态后原地淡出
- [x] **单元格级空白网格与渐进图联调（`src/ui/styles.css`、`src/ui/views.ts`、`src/ui/app.ts`）**：
  - 移除 `.cell-skeleton` 灰色占位块，`.cell-unfilled` 改为干净空白电子表格单元格、`.cell-just-filled` 改为克制 280ms 淡蓝闪入，`.chart-card.is-pending` 采用纯白微网格底纹；
  - `filledRows` 升级为单元格级 `filledCells`，实现 `resolveColumnWavePlan()`、`resolveCellRect()`、`onCellReveal()`（行末可视列揭示时静默补齐非可视列）与 `onChartProgress()`；保障极速模式、`prefers-reduced-motion` 及手动切页签 100% 调用 `ensureAllCellsFilled()` 并直出终态图表
- [x] **单元测试与双模式校验**：新增 `tests/chart-progression.test.ts` 覆盖全部 7 类图表与双内置预设，确认 `tests/core-boundary.test.ts` 及全量 11 个测试文件通过，增量更新 `docs/SPEC.md` 第 12 章与 `docs/PROGRESS.md`，通过 `npm run check` 与 `npm run build:singlefile`
- [x] **M6 审查收口整改（`fix(m6)`）**：
  - `src/engines/swarm-canvas.ts` & `src/ui/app.ts`：`ColumnWaveWorker` 新增 `hasValidPos` / `targetVisible` 严禁在占位坐标绘制悬空指针，仅在切换单元格或 `syncSize()` 后重新测量大幅减少 60fps 强制回流；`resolveColumnWavePlan()` 按表格可视区高度动态计算首屏行数上限（`Math.max(4, Math.min(12, Math.floor(availH / 32)))`）并移除 `resolveCellRect()` 中的主动 `scrollTop` 滚屏，同时将超屏 `FILL_CELL` 事件延后至波浪结束后统一补齐
  - `src/engines/charts.ts` & `src/ui/app.ts`：`ChartManager` 新增 `resetProgressiveState(chartId?)` 清理未完成渐进图步进缓存与残余画布；Act 1 播放中点击「① 经营明细表」保持自然播放不误提前暴露全表，切幕/重播时同步清理未完图表缓存防步进倒退
  - `src/ui/app.ts`：新增 `announcedCharts` 集合，在 `onChartProgress()` 首次进入图表生长起点即刻同步更新顶部 `fx` 公式栏，与微指针画图动作零延迟对齐





