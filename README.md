# 风控报告编辑台

编辑风控评估报告，标注风险指标阈值、处置措施与复核结论，生成风控台账。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台
│   ├── src/domain/           每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 报告编辑 | `report` | 报告编辑 | 报告标题、评估对象、报告编号 |
| 指标采集 | `indicator` | 指标采集 | 指标名称、当前数值、预警阈值 |
| 预警信号 | `alert` | 预警信号 | 指标名称、触发阈值、当前状态 |
| 处置措施 | `measure` | 处置措施 | 对应预警、措施内容、执行期限 |
| 复核结论 | `review` | 复核结论 | 报告编号、复核意见、复核日期 |
| 压力测试 | `stress` | 压力测试 | 测试场景、测试参数、模拟结果 |
| 风险分类 | `category` | 风险分类 | 分类名称、风险等级、影响范围 |
| 数据来源 | `source` | 数据来源 | 来源系统、接口地址、更新频率 |
| 阈值配置 | `threshold` | 阈值配置 | 指标名称、下限值、上限值 |
| 历史追溯 | `history` | 历史追溯 | 报告编号、追溯期间、数据快照 |
| 模板库 | `tpl` | 模板库 | 模板名称、适用领域、评价维度 |
| 法规映射 | `regulation` | 法规映射 | 法规名称、适用条款、合规要求 |
| 跟踪整改 | `track` | 跟踪整改 | 报告编号、整改事项、当前进展 |
| 报告发布 | `publish` | 报告发布 | 报告编号、发布范围、发布日期 |
| 归档规则 | `rule` | 归档规则 | 报告类型、保留年限、清除方式 |
| 任务交接 | `handover` | 任务交接 | 报告编号、交出分析师、接手分析师 |
| 管控看板 | `board` | 管控看板 | 看板名称、展示指标、刷新间隔 |
| 审计追踪 | `audit` | 审计追踪 | 追踪编号、操作记录、操作人员 |

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `risk-report-desk:entries` 这一项，或调用 `resetModule(模块)`。

## 报告证据包

打开报告证据包，选择报告、证据类型及同报告来源。示例报告 REPO-0001 和 REPO-0002 各有配套记录。证据说明支持简单段落与重点。设为公开副本且经复核确认后可进入公开预览，签发生成编号副本，可下载独立 HTML 或归档。本地示例数据和草稿留在浏览器。报告证据包的报告来件登记提供两条示例（正常来件与改变用途的补报新稿）。检查结果落盘留档，预览阶段编辑正文不会冲掉原检查，交班后档案员与接班人可对照同一份检查和实收凭据；来件逐项受理，也可整批登记进复核材料。同一来件补报改变用途的新稿时，可受理为原待核项的补正（接班人按新稿关联交班接领），或维持旧稿待核并独立受理一笔用途变更；接收只按落盘的检查与补正，不取当前编辑内容。

## 构建发布与诊断

在 frontend 运行 `npm run release -- RISK-2026-01`。产物在 `frontend/.release/RISK-2026-01/`。部署时仅上传其中的 `public/`，`diagnostics/` 在内部保留。用 `npm run diagnose -- RISK-2026-01 assets/<脚本名>.js <行> <列>` 定位本项目该次构建的脚本位置，行列从 1 开始。生产发布产物与诊断映射应出自同一次命令。
