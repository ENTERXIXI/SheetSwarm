# AGENTS.md · SheetSwarm 协作与提交铁律

本项目采用「云端架构师 / 代码审查官（Gemini）+ 执行研发工程师（Remote Agent）」通过 GitHub 仓库进行物理隔离协同的模式。所有参与本项目研发的 Agent 必须严格遵守以下铁律：

## 1. 开工前置检查
- **每次开工前必须先完整读取** `docs/SPEC.md` 与 `docs/PROGRESS.md`，明确当前所处里程碑、已完成验收范围与本轮边界。
- 严禁越界提前开发下一里程碑的业务功能；如需对既有设计做出调整，须先记录并等待架构师确认。

## 2. 规格书增量维护原则
- 修改 `docs/SPEC.md` 时，**仅允许按模块增量更新或补充**。
- **严禁删除、清空或覆盖已验收的历史规格章节**，确保所有架构决策与契约可追溯。
- 每个里程碑完成或变更后，须同步更新 `docs/PROGRESS.md` 的状态与验收记录。

## 3. 技术栈与架构红线
- **语言与构建**：TypeScript + Vite + Vitest（零 `node-gyp` / 零 Rust / 零 C++ 原生编译依赖）。
- **UI 层**：纯原生 TypeScript + 原生 CSS（CSS 变量 + 响应式布局），**严禁引入 React / Vue / Tailwind / 任何第三方 UI 组件库**；图标仅使用精简内联 SVG。
- **运行时依赖上限为 2 个**：
  1. `echarts`（按需引入，本地打包，严禁依赖外部 CDN）
  2. `exceljs`（必须使用动态懒加载 `import('exceljs')`，仅在读写 `.xlsx` 时按需加载，严禁在首屏同步引入）
- **核壳彻底分离**：`src/core/` 下所有模块**严禁引用任何 DOM / Window / Document / Canvas API**，确保 100% 可在 Node / Vitest 环境中独立单测，并为未来 MCP / CLI 复用留口。
- **确定性算术零幻觉**：所有统计计算由纯 TS 确定性完成并配合 Vitest 单元测试锁定精度。
- **构建路径兼容**：保持 Vite `base: './'` 相对路径配置，确保 GitHub Pages 子路径部署与单文件离线 HTML 打开时所有静态资源不出现 404。

## 4. 提交前强制校验流程
- **每次提交前必须在本地/远程环境完整运行 `npm run check`**（依次执行 `tsc --noEmit`、`vitest run`、`vite build`）。
- 仅当 `npm run check` 全部通过（退出码为 0）后，方可执行 `git add`、`git commit` 与 `git push`。
- 禁止使用 `--no-verify` 或跳过测试/类型检查强行提交。

## 5. 推送后标准汇报格式
每次 `git push` 完成后，必须向用户提供简明、结构化的交付汇报（便于用户在移动端直接转发给云端 Gemini 审查），至少包含：
1. **Commit SHA**（完整或短 SHA + 仓库/分支信息）
2. **改动文件清单**（或目录树）
3. **`npm run check` 校验结果**（TypeScript / Vitest / Vite build 三项逐一结果）
4. **已知风险点 / 阻塞项 / 下一步建议**（若有则如实说明，无则注明「无」）

## 6. 安全与隐私红线
- **严禁提交任何密钥、API Key、Token、私钥、`.env` 文件或包含真实个人敏感隐私信息的测试样本**。
- `tests/fixtures/` 中仅允许存放彻底脱敏后的测试数据。
