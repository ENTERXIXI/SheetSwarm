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

