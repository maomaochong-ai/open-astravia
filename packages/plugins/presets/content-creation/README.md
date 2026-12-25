<p align="center">
  <img src="icon.png" alt="Astravia 内容创作插件" width="96" />
</p>

<h1 align="center">Astravia · 内容创作插件</h1>

<p align="center">
  用节点画布组织提示词、素材生成与处理流程，并通过可扩展的编排工作区完成内容创作。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/类型-系统预设插件-0b7285" alt="系统预设插件">
  <img src="https://img.shields.io/badge/版本-0.1.73-6b7280" alt="版本 0.1.73">
  <img src="https://img.shields.io/badge/许可-Apache--2.0-blue" alt="Apache-2.0 许可">
</p>

---

内容创作（`content-creation`）是 Astravia 的内置预设插件。它把提示词节点、图片/视频/音频生成、
素材管理、时间线剪辑与短剧改编工作台收进同一个活动栏标签页，同时向 Agent 暴露同一套领域操作，
让「手动拖画布」和「让 Agent 搭工作流」共用一份项目文档、一个撤销栈和一套权限边界。

图片与视频是首批内容能力，不作为插件的产品边界。

## 可以用它做什么

- **创作画布**：提示词、图片生成、视频生成、音频、素材、输出、剪辑与 3D 舞台节点；多画布标签页
  （顶部新建/切换/双击重命名/删除）；画布内搜索、素材抽屉、小地图、框选、底栏运行与任务队列。
- **短剧改编工作台**：拆解原片、选角与剧本、开拍成片三步工作区；角色与镜头管理、逐镜重拍、
  本地成片播放与自动审查。
- **互动影游**：分支故事编辑、变量与路径调试、模板墙、本地试玩与导出。
- **时间线剪辑**：视频轨/音频轨、片段移动裁剪、多轨导出与 FFmpeg 进度。
- **模板库**：内置精选模板、画布模板与参考/复刻模板、自定义模板保存与套用。
- **Agent 工具**：`content_creation_search` / `content_creation_execute` 两个模型工具，渐进披露
  `inspect`、`assets`、`edit`、`run`、`generate`、`project`、`template`、`entity`、`media`、`remake`、
  `interactive`、`h3` 领域操作；生成运行必须经过全局确认弹窗授权。
- **Agent Skill**：内置创意概念、工作流操作、图片创作、视频创作、内容质量审查、多资产 Campaign
  以及短剧改编/漫剧/互动影游等技能，由模型按需通过宿主 `invoke_skill` 调用。
- **内容生产**：OpenAI Images、Replicate、Gemini/Veo、NewAPI 视频适配器与本地 H3 运行时；
  导入素材保存在插件私有素材存储，生成产物写入工作区 `output/`。

## 从这里开始

### 前提

- 已在 Astravia Desktop 中启用「内容创作」系统插件（生产构建默认内置）。
- 本地开发需要仓库根目录执行过依赖安装（Bun），并具备 Node/Bun 环境。

### 开发与校验

在插件目录下执行：

```bash
cd packages/plugins/presets/content-creation

bun run check   # TypeScript 类型检查（tsc --noEmit）
bun run test    # Vitest 全量测试（经仓库统一 runner）
bun run build   # Vite 构建插件产物
```

也可以从仓库根按变更文件运行检查：

```bash
bun run check:quick -- <变更文件...>
```

## 架构边界

```text
React UI（画布 / 工作台 / 设置页）──┐
                                     ├─ ContentCreationWorkspace ─ Command reducer ─ ProjectRepository
Agent（tool handlers / skills）─────┘
```

- **单一写入口**：UI 与 Agent 都只能通过 `ContentCreationWorkspace.dispatch()` 修改项目；领域命令保持
  纯函数，撤销/重做共享同一个原子边界。
- **项目存储**：语义化 schema v6 文档写入 `<cwd>/content-creation.json`；额外画布与索引存放在
  `<cwd>/.content-canvases/`。无工作目录时回退到插件私有存储。生成任务句柄、最多 100 个领域历史
  快照和临时状态只保存在插件私有存储，不写入项目文件。
- **Agent 边界**：Agent 只提交语义节点和连接，不接触画布坐标；返回给模型的文档会去掉画布视图、
  时间戳、预览 URL 与私有存储 ID。外层按完整 Schema 再次校验嵌套输入，生成准备阶段不调用供应商。
- **生成与素材**：供应商适配与素材存储位于独立 `generation` 模块，不进入组件；运行计划按依赖排序，
  真实生成需用户确认。
- **面板隔离**：插件面板根容器 `.otv-canvas-root` 是自洽的布局边界（尺寸约束 + `contain: layout paint`），
  内部侧栏展开收起不得外溢到宿主活动栏；弹层 Portal 只允许落在插件根节点内，禁止退回 `document.body`。
- **样式作用域**：全部 CSS 由 `@astravia-org/plugin-vite` 包进 `@scope ([data-astravia-plugin-root])`；
  同一顶层规则只允许定义一次，契约测试会拦截重复定义。

## 目录结构

```text
packages/plugins/presets/content-creation/
├─ plugin.json                 插件清单：权限、Slots、Agent 技能与命令声明
├─ package.json                包元数据与 check / test / build 脚本
├─ src/
│  ├─ index.tsx                插件入口：注册活动栏标签、设置页、全局槽与 Agent 工具
│  ├─ panel/                   活动栏面板装配（ContentCreationPanel）
│  ├─ canvas/                  画布工作区、侧栏、节点参数坞、弹层与画布样式
│  ├─ node/                    节点定义、卡片、端口与几何计算
│  ├─ studio/                  短剧改编、3D 导演台、模板库与工作台样式
│  ├─ interactive/             互动影游编辑、引擎、模板与导出
│  ├─ timeline/                时间线剪辑、字幕、FFmpeg 导出
│  ├─ generation/              生成计划、供应商适配、素材与产物存储
│  ├─ agent/                   模型工具操作 Schema、语义编辑与状态分析
│  ├─ project/                 项目文档、命令 reducer、迁移、仓库与工作区
│  ├─ settings/                插件设置页
│  ├─ styles/                  设计令牌与全局基础样式
│  └─ ...
├─ test/                       单元、DOM、契约与性能测试（Vitest）
├─ docs/
│  ├─ README.md                设计分析入口
│  └─ adr/                     本插件独立编号的 ADR（0001 起）
├─ locales/                    中英文界面文案
├─ agent/                      Agent 路由提示与技能（SKILL.md）
└─ dist/                       构建产物（随桌面端打包）
```

## 开发约定

- 只通过公开插件 SDK（`@astravia-org/plugin-sdk`）访问宿主能力，不深导宿主或其它包的 `src/**`。
- 面向用户的文案必须走 `locales/` 的 i18n 键，不在组件里写死中英文字面量。
- 新增面板/弹层必须挂在 `.otv-canvas-root` 之内或经 `plugin-portal.ts` 落在插件根节点；不要修改宿主
  `document.body` 或依赖全局样式。
- 修改项目文档结构、命令语义或 Agent 操作 Schema 时，同步更新 `docs/adr/` 与契约测试。
- 测试覆盖遵循仓库 `.agents/skills/astravia-testing/SKILL.md`；`bun run test` 当前要求全绿。

## 权限与安全边界

插件在 `plugin.json` 中声明的权限都是功能所需：

| 权限 | 用途 |
| --- | --- |
| `ui.slot.*` / `ui.shortcuts.register` | 活动栏标签、输入栏动作、全局槽、工作区页面与快捷键 |
| `agent.systemPrompt.write` / `agent.skills.control` | 注入内容创作路由提示与内置技能 |
| `agent.tools.register` / `agent.toolHandler.execute` | 注册并执行 `content_creation_*` 工具 |
| `agent.command.run` / `agent.command.spawn` | 运行经声明的 `ffmpeg` / `h3-ncnn-vulkan` 命令 |
| `agent.session.write` | 把工具结果与运行状态写回宿主会话 |
| `ai.complete` / `media.generate` | 调用宿主 AI 与媒体生成能力 |
| `network.fetch`（`allowedHosts: ["*"]`） | 用户可配置任意 OpenAI 兼容 / 媒体服务端点，因此需要通用出站访问 |
| `fs.read` / `fs.write` | 读取与写入工作区文件、导入素材、导出产物 |
| `storage.read` / `storage.write` | 插件私有存储：生成任务、快照、素材与模板 |
| `secrets.read` / `secrets.write` | 保存用户自配的模型服务密钥 |

外部输入（模型返回、媒体元数据、导入文件、模板与技能文本）进入领域层前都会做结构校验；导出与引用
分析只允许工作区内路径，禁止父目录穿越。

## 文档与决策记录

- 设计分析：[docs/README.md](./docs/README.md)
- 架构决策：[docs/adr/README.md](./docs/adr/README.md)（编号从 0001 起独立分配）

## 致谢与许可

本插件是 Astravia 项目的一部分，遵循仓库根 [Apache-2.0](../../../../LICENSE) 许可；上游署名与第三方
声明见仓库根 [`NOTICE`](../../../../NOTICE)。
