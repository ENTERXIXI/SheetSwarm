# SheetSwarm · AI 多光标智能表格看板 V1 规格说明书（SPEC v1.0）

## 1. 产品定位与立项决策
- 目标受众：开源可传播的爆款级工具产品（炫技视频破圈拉新 + 真干活交付留存）。
- 分发形态：Web-First（零门槛打开即用 + PWA 支持一键安装为桌面独立窗口）+ 单文件离线 HTML 双产物构建；V1 阶段不引入 Electron / Tauri 重型桌面壳。
- 数据策略：底层采用数据无关（Data-Agnostic）通用解析管线；后续以个人收支账单（微信/支付宝/银行 CSV）、电商经营明细表、运营日报表等真实脏数据作为测试验证锚点，持续打磨清洗规则。
- 隐私与 AI 边界：100% 本地浏览器端完成数据解析与数值计算（明细绝不上传服务器）；可选接入用户自填的 OpenAI 兼容 API（含本地 Ollama），仅发送脱敏后的表头与统计摘要生成中文业务洞察。
- 最终交付物：前期突出 30 光标并发施工与大屏交互录屏；落地交付物为整理后的三页式 `.xlsx` 成品工作簿（支持导出 PNG / 离线 HTML 报告）。

## 2. 极简技术栈红线（严禁擅自引入重型框架或原生编译依赖）
- 语言与构建：TypeScript + Vite + Vitest（零 node-gyp / 零 Rust / 零 C++ 编译依赖）。
- UI 层：纯原生 TypeScript + 原生 CSS（CSS 变量 + 响应式布局），严禁引入 React / Vue / Tailwind / 第三方组件库；图标使用精简内联 SVG。
- 运行时依赖仅允许 2 个：
  1. `echarts`（按需引入柱/折/散点气泡/饼环/热力/树状/桑基图，本地打包，绝不依赖外部 CDN）
  2. `exceljs`（必须使用动态懒加载 `import('exceljs')`，仅在读写 `.xlsx` 时加载，避免拖慢首屏）
- CSV / TSV 与剪贴板解析：纯原生 TS 自行实现 RFC 4180 解析器，内置 `TextDecoder('utf-8', { fatal: true })` 失败自动回退 `gb18030` 编码探测（解决国内账单 CSV 乱码问题）。

## 3. 核心工程原则
1. 确定性算术零幻觉：求和、均值、占比、同比/环比、TopN、桑基流向矩阵全部由纯 TS 在 Web Worker 中确定性计算，并由 Vitest 单元测试锁定精度。
2. 核壳彻底分离：`src/core/` 严禁引用任何 DOM / Window / Canvas API，确保 100% 可在 Node/Vitest 环境中单测，并为未来接入 MCP / CLI 留口。
3. 协议驱动演出：顶层 60fps 30 光标画布不得写死固定脚本，必须作为结构化事件（`SwarmEvent`）消费器运行；“极速模式”与“炫技模式”共享同一套计算终态。

## 4. 三层解耦目录结构契约
```text
.
├── AGENTS.md                     # Remote 端协作与提交铁律
├── docs/
│   ├── SPEC.md                   # 本规格书（严禁清空历史验收内容，仅增量更新）
│   └── PROGRESS.md               # 里程碑进度与验收记录
├── reference/                    # （可选）V0 视觉原型参考文件存放区
├── public/
│   ├── manifest.webmanifest      # PWA 桌面安装清单
│   └── presets/                  # 内置行业预设数据（电商/账单/运营，走同一解析管线）
├── src/
│   ├── core/                     # 【纯 TS 无 DOM，100% Vitest 单测覆盖】
│   │   ├── types.ts              # DataTable / ColumnProfile / SwarmEvent / DashboardSpec
│   │   ├── adapter.ts            # CSV/TSV/剪贴板解析 + GB18030 解码 + 脏表头探测 + 清洗留痕
│   │   ├── xlsx-io.ts            # ExcelJS 懒加载读写 + 三页式成品生成器
│   │   ├── profiler.ts           # 列类型嗅探 + 确定性聚合 + 图表推荐 + 2列极简降级
│   │   └── ai-client.ts          # 脱敏摘要构造 + 原生 fetch OpenAI 兼容 SSE 客户端
│   ├── worker/
│   │   └── compute.worker.ts     # Web Worker 包装层，防止大表计算阻塞 60fps 光标
│   ├── engines/
│   │   ├── swarm-canvas.ts       # Retina 30 光标贝塞尔拖尾引擎 + SwarmEvent 消费器
│   │   └── charts.ts             # ECharts 按需封装 + 响应式缩放 + 2x 高清导图
│   ├── ui/
│   │   ├── styles.css            # 类表格壳层、Ribbon 工具栏、移动端竖横屏自适应样式
│   │   ├── views.ts              # 轻量原生 DOM 视图（工具栏/网格/大屏/微调抽屉/AI弹窗）
│   │   └── app.ts                # 状态协调与三层叠放容器
│   └── main.ts
├── tests/
│   ├── fixtures/                 # 真实脱敏脏数据样本
│   ├── adapter.test.ts
│   ├── profiler.test.ts
│   └── xlsx-io.test.ts
├── .github/workflows/
│   └── deploy-pages.yml          # push 至 main 自动校验并部署 GitHub Pages 预览页
├── index.html
├── package.json                  # scripts: dev / typecheck / test / build / build:singlefile / check
├── tsconfig.json
└── vite.config.ts
```

## 5. 核心数据与交付契约
### 5.1 统一标准表模型（L1）
- `DataTable`: `{ sourceName, columns: ColumnMeta[], rows: Record<string, CellValue>[], auditLogs: CleanAuditEntry[] }`
- `CleanAuditEntry`: 记录脏数据清洗轨迹（行号、列名、原值、清洗后值、规则类型如 `currency_strip` / `date_normalize` / `header_skip`），供光标审计演出与明细标亮使用。

### 5.2 演出事件协议（SwarmEvent）
- `CLEAN_CELL`：绿色光标扫过被修正的脏单元格并留痕。
- `CALC_METRIC`：蓝色光标聚焦公式栏并刷新汇总指标。
- `DRAW_CHART`：多光标勾勒图表边框并触发对应 ECharts 图表入场。
- `FLAG_ANOMALY`：橙色光标飞向异动数据格并弹出归因提示。

### 5.3 三页式成品 `.xlsx` 交付规范（ExcelJS）
- Sheet 1 `01_清洗后明细`：自动规范日期/金额/百分比格式、冻结首行、开启自动筛选、斑马纹与异常值底色高亮。
- Sheet 2 `02_智能汇总分析`：按主维度与核心指标自动生成汇总表，必须写入真实 Excel 公式（`SUM`、`SUMIF`、`AVERAGE` 及占比/环比公式），不得只填死数值。
- Sheet 3 `03_可视化看板`：嵌入前端 ECharts `getDataURL({ pixelRatio: 2 })` 生成的高清图表图片，并排版写入数据概览与可选 AI 经营摘要。

## 6. 分阶段开发里程碑
- M0（本次执行）：仓库协作底座 + `docs/SPEC.md` + 极简工程脚手架 + GitHub Pages 自动部署 CI + 冒烟单测通过。
- M1：三层叠放视觉框架 + 60fps `swarm-canvas.ts` 事件驱动光标引擎 + 预设数据首屏炫技演出（桌面/手机双端无溢出）。
- M2：L1 通用解析（拖拽 CSV/XLSX + `Ctrl+V` 剪贴板 + GB18030 + 脏表头清洗留痕）+ L2 确定性统计与 2 列兜底降级 + Web Worker 联调 + Vitest 核心单测。
- M3：炫技/极速双模式 + 维度/指标手动微调抽屉 + 可选脱敏 AI 摘要 + 三页式带公式 `.xlsx` 成品导出 + 单文件离线 HTML 构建。

---

## 7. M1 增量细化契约（v1.1 追加）

### 7.1 架构边界自动化守卫
- 通过 `tests/core-boundary.test.ts` 在 Vitest Node 环境中静态扫描：
  - `src/core/**/*.ts` 严禁引用 `window.`、`document.`、`HTMLElement`、`HTMLCanvasElement`、`CanvasRenderingContext2D`、`localStorage`、`sessionStorage`、`ResizeObserver`、`requestAnimationFrame` 等浏览器全局符号；
  - `src/core/**/*.ts` 严禁静态顶层 `import ... from 'exceljs'`（仅允许 M2/M3 动态 `import('exceljs')`）；
  - `src/**/*.ts` 严禁使用 `import * as echarts from 'echarts'` 或从裸入口 `'echarts'` 导入，强制按需从 `'echarts/core'` 引入。

### 7.2 核心契约与确定性预设包（`src/core/types.ts` & `src/core/presets.ts`）
- 新增 `DashboardAct = 1 | 2 | 3`、`ChartDataset` 强类型联合体（覆盖 `bar` / `line` / `scatter` / `pie` / `heatmap` / `treemap` / `sankey`）、`PresetId = 'ecommerce' | 'personal-ledger'` 与 `PresetBundle`。
- `BaseSwarmEvent` 增量补充可选演出调度字段：`act`、`label`、`cursorCount`、`durationMs`；`ChartSpec` 增量补充可选 `act`、`subtitle`、`dataset`，保持 M0 契约 100% 向后兼容。
- 内置 2 套脱敏确定性预设：
  - `ecommerce`（默认，18 行 × 9 列，全渠道电商经营明细）；
  - `personal-ledger`（18 行 × 6 列，个人月度收支账单）。
- 所有汇总 KPI、Act 2（KPI 趋势折线、效率气泡散点、大区/账户堆叠趋势、2 层嵌套树状图）与 Act 3（热力矩阵、中心指数环形图、3 层边权守恒桑基图、Top 6 渐变条形图）均由纯函数直接从 `table.rows` 聚合生成，并由 `tests/presets.test.ts` 锁定算术精度与桑基守恒。

### 7.3 引擎与三层叠放工作台协议
- **`ChartManager`（`src/engines/charts.ts`）**：仅在目标容器可见且宽高 > 0 时渲染 ECharts 实例，未显示容器自动进入待渲染队列并在可见或 `ResizeObserver`（rAF 节流）触发时无塌陷补绘；预留 `exportChartDataUrl(chartId, pixelRatio = 2)` 供 M3 导出。
- **`SwarmCanvasEngine`（`src/engines/swarm-canvas.ts`）**：DPR 钳制 `<= 2`，单帧 `dt <= 50ms`，切后台自动暂停，遵守 `prefers-reduced-motion`；通过 `resolveTargetRect(event)` 动态测量 `[data-cell]`、`[data-fx-bar]`、`[data-chart-id]` 实时坐标驱动 30 光标三次贝塞尔飞行与虚线选区脉冲，零写死像素坐标。
- **三层叠放工作台（`src/ui/`）**：顶部紧凑 Ribbon 工具栏 + 中部 `workspace-body`（含 `fx` 公式栏、三幕内容面板及顶层 `pointer-events: none` 光标画布）+ 底部三页签栏（`① 经营明细表` / `② 区域洞察` / `③ 综合大屏`），支持桌面 2×2 BI 网格与手机竖横屏无溢出自适应。

---

## 8. M2 增量细化契约（v1.2 追加）

### 8.1 增量类型契约（`src/core/types.ts`）
- 在 100% 向后兼容 M0/M1 契约的基础上增量补充：
  - `IngestWarning`（`{ code, message }`）：统一表达编码回退、表头跳行、汇总行剥离、工作表自动选取、2 列降级等非阻塞提示；
  - `IngestResult`（`{ table, dashboard, warnings, detectedEncoding?, skippedHeaderRows }`）：L1 + L2 全管线统一交付产物；
  - `ComputeWorkerRequest` / `ComputeWorkerResponse`：支持 `csv-bytes`、`xlsx-bytes`、`pasted-text` 三类请求并强制携带递增 `requestId` 与 `sourceName`。

### 8.2 L1 通用解析与懒加载读取（`src/core/adapter.ts` & `src/core/xlsx-io.ts`）
- **编码与分隔符解析**：`decodeTextBuffer()` 自动剥离 UTF-8 BOM，优先 `TextDecoder('utf-8', { fatal: true })`，失败则无乱码回退 `gb18030`；`parseDelimitedText()` 为纯原生 RFC 4180 解析器，自动探测 `,` / `\t` / `;`，完整支持引号包裹、单元格内换行与 `""` 转义。
- **脏数据清洗与审计留痕**：`buildTableFromMatrix()` 自动探测并跳过账单说明行、分隔线与横向合并标题行（记入 `auditLogs` 的 `header_skip`），自动补齐空列名、去重重复列名、剥离末尾“合计/总计/小计”行防止 KPI 重复累加；逐列采样推断 `currency` / `percent` / `date` / `number` / `boolean` / `string`，确定性清洗币种符号、千分位、括号负数、全角符号、多格式日期（含 `Date` 对象）与首尾空白，并记录 `CleanAuditEntry`。
- **`.xlsx` 懒加载**：`parseXlsxBuffer()` 仅在函数体内执行动态 `await import('exceljs')`（构建期独立拆 chunk，首屏入口零打入）；自动选取有效单元格最多的非隐藏工作表，展平合并单元格，并兼容公式 `.result`、富文本 `.richText` 与日期单元格。

### 8.3 L2 确定性画像、防环桑基与 2 列优雅降级（`src/core/profiler.ts`）
- `buildDashboardFromTable()` 自动计算全列 `ColumnProfile`，避开纯 ID / 序号列识别主次指标、日期轴与低基数维度（`uniqueCount` 2~30 优先），生成带合法 Excel 公式的 KPI 与 Act 2 / Act 3 BI 图表。
- **防环守恒桑基**：跨层同名节点自动追加层前缀消除成环风险，底层采用整型分（cents）汇总确保层间边权与中间节点出入流 100% 守恒。
- **2 列极简降级**：当表格仅 2 列或仅有 1 维度 + 1 指标时自动标记 `degradedTwoColumnMode: true`，收敛为 KPI + 占比环形图 + 分布柱图 + Top 排行条形图，绝不产出空图或 `NaN`。
- **确定性异动与节奏控制**：基于主指标 $|x - \mu| > 2\sigma$ 或百分比列 $< -10\%$ 最多提取 3 条中文归因 `FLAG_ANOMALY`；`CLEAN_CELL` 演出事件最多抽样 8 条确保大表节奏紧凑。

### 8.4 Web Worker 后台管线与导入交互（`src/worker/` & `src/ui/`）
- `ComputeClient` 在常规 Web 构建中使用 ES Module Web Worker（`vite.config.ts` 配置 `worker.format = 'es'`）后台执行，防止阻塞 60fps 光标；在 `singlefile` 离线构建或 Worker 不可用/初始化失败时自动回退至主线程异步执行，并通过递增 `requestId` 自动丢弃过期并发结果。
- 工作台统一采用 `hydrateDataset()` 驱动预设与用户导入数据，支持 Ribbon 按钮选文件、全窗口 Drag & Drop、全局 `Ctrl/Cmd+V` 剪贴板粘贴（输入框内放行）、20MB 单文件上限保护、可关闭提示条、2 列降级自适应网格，以及 Act 1 超 200 行大表 DOM 保护（渲染前 200 行 + 命中事件行，全量参与确定性计算）。

---

## 9. M3 增量细化契约（v1.3 追加）

### 9.1 M2 精度与体验收口契约
- **`inferColumnType()`（`src/core/adapter.ts`）**：无 `%` 符号纯数字列仅在至少 80% 非空样本满足 $|v| \le 2$ 且表头命中比率关键词时才判定为 `'percent'`，防止 `.xlsx` 整型折扣/评分（如 `85`、`92`）误判为 `8500.0%`。
- **高精度聚合与特殊口径（`src/core/profiler.ts`）**：
  - 整型缩放因子由 `100` 升级至 `10000`（`toScaledInt` / `fromScaledInt`），消除 3~4 位小数逐行截断误差并保持桑基图 100% 边权守恒；
  - 排除自由文本备注/说明列（`NOTE_HEADER_RE`）避免误入默认分组维度；
  - `'percent'` 类型指标输出到 ECharts `dataset` 时统一按 `round2(v * 100)` 映射至百分数刻度并配 `'%'` 单位；
  - 混合正负号双向流水指标在占比环图、树图、桑基图等非负面积图表中自动按绝对值聚合（防支出行静默丢失），并在对应图表 `subtitle` 中标注「含双向正负流水，按绝对规模聚合」。
- **Worker 与异常态收口（`src/worker/client.ts` & `src/ui/app.ts`）**：`ComputeClient` 暴露 `isUsingWorker(): boolean` 且主线程回退分支采用动态 `await import('./pipeline')`；导入失败时恢复 `fx` 公式栏为当前保留看板的 `READY` 状态，并监听 `window` `blur` 事件清零 `dragDepth` 防拖拽蒙层卡死。

### 9.2 口径微调与脱敏 AI 摘要引擎（`src/core/types.ts` & `src/core/ai-client.ts`）
- 增量扩展 `ProfileOverrides`、`SanitizedBusinessDigest`、`AiEndpointConfig`、`InsightItem`、`ExportedChartImage` 与 `WorkbookExportPayload`（100% 兼容 M0~M2）。
- `buildDashboardFromTable(table, overrides?)` 支持指定主/次指标与主/次分类维度（无效 key 自动安全回退至推荐列），完整重算 KPI、Act 2/3 图表、异动检测与 `SwarmEvent[]`，并在 `DashboardSpec.resolvedMapping` 回写生效口径。
- `buildSanitizedDigest(table, dashboard)` 严守隐私红线：绝不访问 `table.rows`，不透传自由文本列 `min`/`max` 或备注字符串，仅输出表结构统计、KPI、各图前 5 聚合桶与纯数值异动偏离。
- `buildLocalDeterministicInsights(dashboard)` 零 API Key 确定性生成 3 条中文结构化洞察（核心盘面总览、头部结构集中度、异动风险与复核建议）。
- `streamBusinessInsights()` 使用原生 `fetch` 对接 OpenAI 兼容 `/chat/completions`，兼容 SSE 流式分片与普通 JSON 响应，支持 `AbortSignal` 中止并对本地 Ollama 提供 `OLLAMA_ORIGINS="*"` 中文排障提示。

### 9.3 多形态离线交付引擎（`src/engines/charts.ts`、`src/core/xlsx-io.ts`、`src/core/html-snapshot.ts`、`src/engines/png-exporter.ts`）
- **离屏 2x 导图**：`exportAllChartsOffscreen()` 在临时隐藏 `760×420` 容器中以 `animate: false` 导出 2x PNG（不受非活跃页签或手机窄屏影响），导出后立即 `dispose()` 并移除 DOM。
- **三页式真公式 `.xlsx`（懒加载 ExcelJS）**：`exportWorkbookToXlsx()` 动态 `await import('exceljs')` 生成：
  - `01_清洗后明细`：冻结首行、自动筛选、列类型 `numFmt`、斑马纹/清洗绿/异动橙高亮、自适应列宽及 `=+-@` 前缀防公式注入转义；
  - `02_智能汇总分析`：跨表引用公式 KPI（含确定性 `result` 缓存）+ 按主维度 Top 30 分类汇总表（真实 `SUMIF`、`COUNTIF`、占比与底部 `SUM` 总计行，条件内转义双引号）；
  - `03_可视化看板`：标题、规模、导出时间、经营洞察（AI 优先、未配置回退本地确定性洞察）及 2 列排版 2x 高清图表图片。
- **单文件离线 HTML & 原生 Canvas 2D 长图 PNG**：`buildOfflineHtmlSnapshot()` 生成零外链、严格 `escapeHtml` 防 XSS 的离线单文件 HTML 报告（含 Base64 图表与前 200 行明细）；`exportDashboardToLongPng()` 使用原生 Canvas 2D 零依赖合成 2x Retina 长图 PNG `Blob`。

---

## 10. M4 增量细化契约（v1.4 追加）

### 10.1 渐进填数协议扩展（`src/core/types.ts`、`src/core/presets.ts`、`src/core/profiler.ts`）
- **`SwarmEventType` 与 `FillCellEvent`**：在 100% 兼容 M0~M3 契约的前提下新增 `'FILL_CELL'` 事件类型与 `FillCellEvent` 接口（含 `rowIndex`、`columnKey?`、`rowIndices?`、`revealAllRemaining?`）；并在 `CalcMetricEvent` 补充可选 `columnKey?: string` 关联指标数据列。
- **Act 1 填数波次与施工节奏**：`buildSwarmEvents()` 在 `CLEAN_CELL` 之前统一生成归属 `act: 1` 的渐进填数事件——针对前 `Math.min(rows.length, 12)` 行生成 6~10 个 1~2 行粒度 `FILL_CELL` 事件（单步 `380ms`），超出部分末尾追加 1 条 `revealAllRemaining: true` 收尾；同时适度放缓后续四类事件默认时长（`CLEAN_CELL` `620ms`、`CALC_METRIC` `760ms`、`FLAG_ANOMALY` `760ms`、`DRAW_CHART` `920ms`）。

### 10.2 任务绑定 8 工位协同引擎（`src/engines/swarm-canvas.ts`）
- **彻底取消无效漫游**：删除 `assignAmbientPath()` 与 30 只随机漫游假光标，改为 8 只具名角色工位（`录入员 A/B/C`、`清洗校准`、`公式引擎`、`异动哨兵`、`图表画师 A/B`），每只光标带独立 `opacity`（`0..1`），未分配任务的光标停顿后平滑淡出至 `0` 并隐藏。
- **阶段有序 + 适量并发调度**：`FILL_CELL` 桌面端最多 3 工位错峰并发（手机 `< 768px` 最多 2 工位）；`CLEAN_CELL` 桌面端最多 2 工位并发（手机 1 工位）；`CALC_METRIC` 与 `FLAG_ANOMALY` 严格单工位；`DRAW_CHART` 桌面端最多 2 工位并发、手机严格 1 工位串行防 `scrollIntoView` 抖动；阶段与幕次切换严格等待在途工位清零。
- **4 类真实可视化施工动作**：`FILL_CELL` 逐格实线激活落数、`CLEAN_CELL` 绿色精准扫描校对、`CALC_METRIC` 借由 `resolveSecondaryRect()` 真实下拉半透明蓝色 Excel 列选区后飞向 KPI 卡片点亮、`DRAW_CHART` 左上→右下对角线拖拽虚线选框（带四角控制点与实时像素尺寸微标）松手成图；拖尾收紧至 `MAX_TRAIL_POINTS = 7` 且支持 `SwarmSpeed = 0.5 | 1 | 1.5 | 2`。

### 10.3 渐进填数 UI 与 `0.5x` 慢放控制（`src/ui/`）
- Ribbon 倍速控件扩展为 `0.5x / 1x / 1.5x / 2x`，品牌徽章更新为「多智能体协同表格看板」；
- `renderSheetTable()` 与 `populateCellContent()` 支持 `filledRows` 渐进填数骨架（`.cell-unfilled` 与 `.cell-just-filled`），`.chart-card.is-pending` 采用清爽虚线网格占位槽；极速模式、`prefers-reduced-motion` 及跳至 Act 2/3 时确定性补齐全部可见行，绝不残留空白骨架格。

---

## 11. M5 增量细化契约（v1.5 追加）

### 11.1 M4 真机动画与窄屏体验收口
- **`SwarmCanvasEngine`（`src/engines/swarm-canvas.ts`）**：`DRAW_CHART` 实时像素尺寸微标 `bx` 下限钳制 `Math.max(boxX + 4, ...)` 防起拖初段左溢；`completePlayback()` 清屏延时调整为 `Math.ceil(380 / this.speed)` 保证 `0.5x` 慢放淡出完整。
- **工作台交互（`src/ui/app.ts`）**：`scheduledCleanKeys` 提升为闭包级 `Set<string>` 实现 `revealRowInTable()` $O(1)$ 查询；`scrollCellIntoSheetView(el, verticalOnly)` 在 `< 768px` 手机窄屏对 `FILL_CELL` 优先定位当前横向可见列并仅做垂直滚动，消除双工位并发录入左右抽搐；`resolveSecondaryRect()` 在指标列全部处于横向视口外时先对齐首行单元格居中后再测量列选区矩形。

### 11.2 多文件 / 多 Sheet 导入与核心类型扩展（`src/core/types.ts`、`src/core/xlsx-io.ts`、`src/worker/`）
- 在 100% 向后兼容 M0~M4 契约的基础上新增：`WorkspaceTableItem`、`TableAppendResult`、`JoinCandidate`、`TableJoinResult`、`BatchFileInput`、`BatchIngestSheetResult`、`BatchIngestOutput` 与 `ComputeWorkerRequest` / `ComputeWorkerResponse` 的 `batch-inputs` 原子批量分支。
- `parseXlsxAllSheets(buffer, sourceName)` 懒加载 ExcelJS 遍历所有非隐藏非空有效工作表，展平合并单元格并逐表调用 `buildTableFromMatrix()` 清洗，保留原有 `parseXlsxBuffer()` 不变。
- `executeBatchIngest()` 与 `ComputeClient.parseBatchInputs()` 分配单一 `requestId` 原子执行整批 CSV/XLSX 解析，单文件损坏记入 `failedFiles` 不中断合法文件，并在 `singlefile` 离线模式下自动异步回退主线程。

### 11.3 纯 TS 多表融合引擎（`src/core/multi-table.ts`，纯 TS 无 DOM）
- `computeSchemaOverlap(tables)`：按标准化列名（`trim().toLowerCase()`）计算多表平均 Jaccard 列重合度（`0..1`）。
- `appendTables(items, options?)`：求列并集（首表列序优先）、安全合并类型（`currency + number → currency`，与文本混用退化为 `string`）、缺失列补 `null` 并标 `nullable: true`、可选首列自动插 `来源表`（冲突自动重命名 `来源表_合并`）、按累计 `rowOffset` 与新列键重映射非 `header_skip` `auditLogs`（上限 5000 条）。
- `suggestJoinCandidates(left, right)`：排除纯空列/货币/百分比/浮点/布尔列，采样左表前 500 行计算右表命中率并结合列名相似度返回 Top 5 候选关联键。
- `joinTables(left, right, options)`：执行严格保持左表行数的确定性 **Left Join**；忽略空键，右表重复键仅保留首条匹配并累计 `duplicateRightKeys` + 写入警告防金额翻倍；重名右表列追加 `(${shortRightName})` 去重并重映射左表 `auditLogs`。

### 11.4 多表工作区与融合中心 UI（`src/ui/`）
- 支持 `fileInput.multiple = true`、多文件全窗口拖拽与连续「+ 追加导入更多表」（工作区上限 12 张表，单文件 ≤ 20MB、单次总计 ≤ 50MB）；当单次导入产出 ≥ 2 张表且列重合度 ≥ 0.6 时在 `ingestBanner` 提供「一键纵向合并这 N 张表」快捷操作。
- Ribbon 新增「多表融合」按钮及数量徽章，弹窗集成「已载入数据表清单」「纵向追加合并（Append）」与「跨表关联（Left Join）」三区块，合并/关联结果表无缝接入渐进演出、口径微调、脱敏 AI 洞察与三页式 `.xlsx` / PNG / HTML 导出。

### 11.5 M5.1 自动联合分析与动态模块加载加固（v1.5.1 追加）
- **纯 TS 自动融合决策（`src/core/types.ts` & `src/core/multi-table.ts`）**：新增 `AutoFusionPlan` 联合类型与 `planAutoFusion(items)` 纯函数——表数 `< 2` 返回 `'none'`；多表 `computeSchemaOverlap >= 0.45` 返回 `'append'`；否则取按行数降序前两张表调用 `suggestJoinCandidates()`，若首位候选满足 `overlapRate >= 0.5 && score >= 0.55` 返回 `'join'`（必要时支持反向校验确保事实表为左表）；其余返回 `'none'`。
- **默认自动并入联合分析（`src/ui/views.ts`、`src/ui/styles.css`、`src/ui/app.ts`）**：多表融合中心清单上方新增「导入多文件 / 多 Sheet 时自动并入联合分析」勾选开关（默认开启）；常规导入流程下当已导入原表（`kind === 'imported'`）达到 ≥ 2 张（支持单次多选及分次连续导入）时自动执行 `planAutoFusion()` 并原地更新/创建 `autoMergedWorkspaceId` 对应的联合总表立即激活分析，严禁对既有派生合并表二次套娃累加；删除原表或清空工作区时同步重算或清理 `autoMergedWorkspaceId`。
- **`.xlsx` 动态模块加载回退与版本缓存过期防卫（`src/worker/client.ts`、`src/main.ts`、`src/ui/app.ts`）**：`ComputeClient` 导出 `isModuleLoadError()` 并在 Worker 返回动态导入模块失败（含 Safari `Importing a module script failed.`、`Failed to fetch dynamically imported module`、`error loading dynamically imported module` 或 `batchResult.failedFiles` 命中）时自动禁用 Worker 并于主线程自动重试一次；入口 `src/main.ts` 监听 `vite:preloadError` 配合 `sessionStorage`（60s 内至多刷新 1 次）防御发版旧缓存；若主线程重试后仍命中模块加载错误则在提示条清晰提示缓存过期并提供「立即刷新页面」快捷按钮。

---

## 12. M6 增量细化契约（v1.6 追加）

### 12.1 核心渐进切片契约与纯 TS 切片引擎（`src/core/types.ts` & `src/core/chart-progression.ts`）
- 在 100% 向后兼容 M0~M5 契约的前提下增量补充：
  - `PieSlice` 与 `TreemapNode` 增加可选 `isPlaceholder?: boolean` 占位片标记；
  - 新增 `ChartAxisBounds`、`ChartFocusHint`（覆盖 `cartesian` / `scatter` / `pie-arc` / `heatmap` / `normalized`）与 `ProgressiveChartFrame`。
- `sliceChartDatasetForProgress(dataset, progress)`（纯 TS 无 DOM，零 `NaN`）在 `progress >= 1` 时返回原 `dataset`（无占位片、无 `axisBounds`、`focusHints = []`）；在 `progress ∈ [0, 1)` 时按 7 类图表离散步进（最多 14 步）生成防轴跳动切片与前沿聚焦提示：
  - `line`：保留全量 `categories` 并锁定全量 `yMin/yMax`，前 `k` 点展开并输出每条折线前沿 `cartesian` 提示；
  - `bar`：锁定值轴 `yMin/yMax`（水平条锁定 `xMin/xMax`），垂直/堆叠自左向右、水平 Top 排行按排名自上而下展开并输出前沿 `cartesian` 提示；
  - `scatter`：锁定留 8% 边距的全量 `xMin/xMax/yMin/yMax`，按 `x` 升序逐点追加并输出 `scatter` 提示；
  - `pie`：顺时针保留前 `k` 真实扇区并追加透明 `isPlaceholder: true` 守恒占位片，输出 `pie-arc` 提示；
  - `heatmap`：严格按对角斜波浪序 `(xi + yi, yi)` 逐批点亮并保持 `min/max` 色阶锁定，输出 `heatmap` 提示；
  - `treemap`：逐块展开叶节点并追加 `isPlaceholder: true` 稳住已落定瓦片位置，输出 `normalized` 提示；
  - `sankey`：先展开 depth `0 → 1` 边再展开 depth `1 → 2` 边，输出自左向右推进的 `normalized` 提示。

### 12.2 渐进图表渲染与前沿像素解析（`src/engines/charts.ts`）
- `buildLineOption` / `buildBarOption` / `buildScatterOption` 支持可选 `axisBounds` 锁定值轴；`buildPieOption` 与 `buildTreemapOption` 将 `isPlaceholder: true` 设为透明无边框、无标签、无 Tooltip、禁用 `emphasis`。
- `ChartManager` 新增 `progressiveSteps` 步进缓存与 `renderChartProgressive(container, spec, progress)`：仅在 `stepIndex` 变化或首次初始化时调用轻快 `setOption`（`animationDuration: 150, animationDurationUpdate: 160, animationEasingUpdate: 'cubicOut'`），并将 `focusHints` 转为容器相对像素坐标（`cartesian` / `scatter` / `heatmap` 优先 `convertToPixel` 失败安全回退比例坐标；`pie-arc` 按圆心与中值半径三角函数解析；`normalized` 直接映射绘图区比例）。

### 12.3 极简微指针、斜波浪列步进与针尖贴合生长（`src/engines/swarm-canvas.ts` & `src/ui/`）
- **极简无拖尾微指针**：移除运动拖尾与浮动汉字角色胶囊，统一绘制 **11.5px × 8.8px** 锐利彩色三角微指针（`1.2px` 纯白描边 + 轻阴影）。
- **Act 1 斜波浪一列一光标垂直逐格下落**：桌面端最多 7 列、手机端 `< 768px` 最多 3 列当前横向可视列，相邻列错开 2 行沿列中心垂直逐格下行（约 `85ms/格`，受 `speed` 倍速控制），落格闪现 1.5px 同色细框（~180ms 淡出）并按单元格级揭示干净空白网格（移除灰色骨架条，280ms 柔和淡蓝闪入）；行末可视列揭示时静默补齐非可视列，防止横向滚动出现空白。
- **Act 2/3 针尖贴合渐进成图**：`DRAW_CHART` 默认 `1150ms`（桌面最多 2 图并发、手机严格 1 图串行）；`0%→12%` 极简虚线引导框切入（移除黑色像素尺寸徽标）、`12%→92%` 低通阻尼紧贴新生图形前沿生长、`92%→100%` 锁定终态后原地淡出；极速模式、`prefers-reduced-motion` 及手动切页签确定性调用 `ensureAllCellsFilled()` 并直出终态图表。



