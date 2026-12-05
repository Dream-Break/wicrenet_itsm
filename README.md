# NovaITSM — 轻量化 AI 可配置 ITSM 平台

对标 BMC Helix (Smart IT + DWP) 与 Ivanti Service Manager 业务深度，采用 **DWP 前后端解耦架构** 与 **AI + 内置 Git 沙盒热发布** 取代传统繁琐低代码配置。

## 核心架构亮点

1. **DWP 与运维工作台彻底解耦**：
   - `apps/console`（端口 `5173`）：ITSM 运维工作台（Smart IT 风格），支持不部署自助门户时独立运行（含内部代客提单）。
   - `apps/portal`（端口 `5174`）：DWP 员工自助门户，可独立构建、独立分布式部署或作为可选模块提供。
2. **稳定内核 + AI 可编程扩展区（Built-in Git Sandbox）**：
   - 后端首次启动自动将 `extensions-seed/` 初始化为独立 Git 仓库 `server/data/extensions-repo/`（不污染外层项目 Git）。
   - 在「AI 配置沙盒」创建会话时，自动执行 `git worktree add -b sandbox/<id>` + 克隆样本 SQLite 数据库 + 拉起独立沙盒预览进程，并自动拦截所有外发通知（Email/飞书/企微）。
   - 支持自然语言修改表单/字段/列表列（`config/*.json`）、后端生命周期钩子（`hooks/*.js`）及前端热加载组件（`widgets/CustomWidgets.jsx`，由 `esbuild` 实时编译）。
   - 右侧提供 Console / DWP 双端实时可交互预览 iframe；确认无误后点击「确认合并并上线」执行 `git merge --no-ff` 并毫秒级热加载到生产，且支持 Git 历史一键回滚。
3. **一期深化核心业务**：
   - **事件管理 (Incident)**：完整 ITIL 状态机（新建/已分派/处理中/挂起含原因/已解决含解决码/已关闭/已取消）、影响度×紧急度→P1-P4 优先级矩阵、多级分类+自动路由、5×8/7×24 双 SLA（挂起暂停与恢复补偿）、对外/内部 Work Info、附件、主从事件批量解决、预留变更/问题/CI 关联槽位。
   - **服务请求 (Service Request)**：多级服务目录、服务项独立动态表单、多级串/并行审批（直属主管/支持组负责人/角色/指定人）、审批通过后自动按模板拆解串/并行履行子任务（统一 `tasks` 底座）、阶段自动解锁与父单自动交付、CSAT 满意度评价。
   - **平台公共底座**：部门/汇报线/支持组/RBAC 与可插拔 `data_scope`（全表预留 `tenant_id`）、站内信 + Email SMTP + 飞书/企微通道与模板、定时任务调度（SLA 巡检/自动关单/审批催办）、审计日志、运营报表与 CSV 导出、OpenAI 兼容多模型配置（AES-256 加密存库）。

## 本地快速启动

需要 Node.js >= 22 与 Git。

```bash
# 1. 安装所有子工程依赖（首次）
npm run install:all

# 2. 一键同时启动 后端(3100) + Console(5173) + DWP Portal(5174)
npm run dev

# 运行后端全链路集成测试
npm test

# 构建生产包（验证双前端独立构建）
npm run build

# 重置演示数据库
npm run db:reset
```

## 默认演示账号（密码均为 `123456`）

| 账号 | 姓名 | 角色 | 推荐登录端 |
| --- | --- | --- | --- |
| `admin` | 张明 | 系统管理员（含 AI 沙盒与后台管理） | Console (`http://localhost:5173`) |
| `lead` | 李敏 | IT 运维主管（二级审批人） | Console (`http://localhost:5173`) |
| `agent1` | 王磊 | 一线服务台坐席 | Console (`http://localhost:5173`) |
| `agent2` | 陈涛 | 网络与安全工程师 | Console (`http://localhost:5173`) |
| `agent3` | 赵阳 | 业务应用支持工程师 | Console (`http://localhost:5173`) |
| `manager` | 周建国 | 研发中心总监（2 条待审批演示单） | DWP Portal (`http://localhost:5174`) |
| `emp1` | 林小雨 | 研发员工（直属主管：周建国） | DWP Portal (`http://localhost:5174`) |
| `emp2` | 孙浩 | 财务员工（直属主管：周建国） | DWP Portal (`http://localhost:5174`) |
