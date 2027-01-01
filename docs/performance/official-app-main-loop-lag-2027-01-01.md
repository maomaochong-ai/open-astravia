# 正式版 0.6.78 主进程卡顿根因与优化报告（2027-01-01）

## 1. 结论

正式版 0.6.78 在用户删除全部会话后仍周期性出现主进程卡顿。日志与源码核对表明，
卡顿与会话历史无关，主因是若干主进程热点路径在每次调用时重复执行同步文件系统扫描：
开放能力市场目录校验、系统插件目录指纹、技能列表全量重载，以及插件注册表读取；
渲染进程同时存在蜂群会话推送订阅重复注册 IPC 监听器的问题。

本轮针对上述根因做了五处优化，并补充了对应的自动化测试。本文记录日志证据、
根因、已实施改动、已完成的验证以及仍未验证的事项。

## 2. 现象与日志证据

来自正式版 0.6.78 本机日志（`~/.astravia/desktop-app/logs/`）：

- 主进程日志持续出现 `main loop blocked`，间隔约 12 秒，单次阻塞 300–2238ms。
- 同期 `main loop profile` 的 hot 函数集中在 `readdirSync`、`realpathSync`、`readFileUtf8`。
- 技能日志在 1 分钟内出现 12 次 `[skills] loaded total:136`，每次都会重新发现并解析全部 136 个技能。
- 渲染进程日志出现 `MaxListenersExceededWarning: 11 astravia:agent-swarm:session-updated listeners added`。
- 用户删除全部会话后上述现象仍存在，说明阻塞源不在已删除的会话数据中。

## 3. 根因分析

### 3.1 开放能力市场目录重复同步扫描

`apps/desktop/src/main/abilities/open-marketplace/marketplace-catalog.ts` 的
`loadMarketplaceCatalog` 会递归校验每个能力包（`assertSafeSkillTree` 的
`readdirSync`/`readFileSync`，以及 `packageDirectory` 的 `realpathSync`/`lstatSync`）。

`OpenMarketplaceService` 只有 `memorySnapshot` 缓存 `list()`/`listCached()` 的结果；
`mcpSetupStatus()`、`install()`、`prepareMcp()` 每次都会调用 `readActiveMarketplace()`，
重新读取状态与清单，并再次执行整棵快照目录的同步递归扫描。渲染进程的
`getOpenMcpSetupStatus` 与 `listOpenMarketplaces` 会在能力页、添加入口等场景反复触发这些路径，
对应 profile 中的 `readdirSync`/`realpathSync`/`readFileUtf8` 热点。

### 3.2 系统插件目录每次 list 都计算完整指纹

本地提交为 `SystemPluginCatalog` 增加了 `directorySignature`：每次 `list(force=false)`
都会对系统插件根目录执行 `readdirSync`，对每个插件执行 `statSync`、
`readFileSync(plugin.json)` 以及 `readdirSync(dist)`。

在打包版中系统插件随安装包发布、运行期不可变；但 `listPlugins()` 在权限判定、
服务、技能、插件能力等热路径被高频调用，因此每次调用都会同步扫描整个系统插件目录，
安装的内置插件越多阻塞越明显。

### 3.3 技能列表每次全量 discovery

`SkillService.list(cwd)` 每次调用都新建 `createDesktopSkillResourceRuntime(...)` 并
`await loader.reload()`。即使技能内容没有变化，也会对全部技能（日志中为 136 个）执行
完整发现、读取与解析。多个 renderer hook 与插件会反复调用 `skills.list`，
与日志中 1 分钟 12 次 `[skills] loaded total:136` 吻合。

### 3.4 蜂群会话推送订阅叠加 IPC 监听器

`apps/desktop/src/preload/apis/agent-swarm.ts` 的 `subscribe` 每次订阅都会
`ipc.on("astravia:agent-swarm:session-updated", listener)`，并各自在回调中按
`subscriptionId` 过滤。多个组件同时订阅时监听器数量线性增长，超过默认上限 10 后
触发 `MaxListenersExceededWarning: 11 ... listeners added`。

### 3.5 插件注册表读取

`apps/desktop/src/main/plugins/plugin-catalog.ts` 的 `listPlugins()` 每次都会
`pluginRegistry.read()`，同步读取并解析 `plugins-manifest.json`。系统插件目录缓存之后，
这仍是主进程高频路径上的同步文件读取。

## 4. 已实施优化

### 4.1 缓存已验证的活动市场目录并合并并发读取

- 文件：`apps/desktop/src/main/abilities/open-marketplace/open-marketplace-service.ts`
- 新增按 `sourceId/repository/sourceRef/archiveUrl/schemaVersion/marketplaceVersion/syncedAt/archiveSha256/snapshotRoot`
  组成的键缓存 `ActiveMarketplace`（含清单、`listedSlugs` 与已校验能力）。
- 状态文件在同步后替换会改变键，缓存自然失效；并发读取同一键时共享同一个加载 Promise，
  不同键并发时只缓存最后一次请求对应的结果，旧加载结果不会覆盖新键缓存。
- `mcpSetupStatus()`、`install()`、`prepareMcp()` 复用缓存结果，不再重复同步递归扫描快照目录。
- 新增测试覆盖：已校验的活动目录可被复用（测试注入的 MCP 状态/准备实现不读取磁盘，
  因此删除快照后仍命中缓存）；状态变化（`syncedAt` 更新）后缓存失效并重新校验。
  生产的 `readMcpSetupStatus`/`prepareMcp` 仍从快照目录读取能力包文件，快照缺失时不会返回过期的“已完成”状态。

### 4.2 打包版系统插件首次缓存后不再扫描目录

- 文件：`apps/desktop/src/main/plugins/plugin-system-catalog.ts`
- `isPackaged: true` 且已有缓存时，`list(force=false)` 直接返回缓存，不调用 `baseDir()`，
  也不再计算目录指纹；显式 `force=true` 或偏好变更后的刷新仍可重建。
- 开发版（`isPackaged: false`）保留按目录变化刷新指纹的行为，便于本地重建内建插件后立即看到更新。
- 测试：开发刷新用例改为 `isPackaged: false`；新增打包版测试，预热缓存后写入新插件并再次
  `list()`，断言仍返回缓存且 `baseDir()` 调用次数不增加。

### 4.3 技能运行时按条件复用并走变更检测快路径

- 文件：`apps/desktop/src/main/skills/skill-service.ts`
- 以 `(cwd, includeAgentSkills, additionalSkillPaths)` 作为键缓存技能运行时，首次创建时执行
  `reload()`；后续调用使用 `refreshSkillsIfChanged()` 指纹快路径，仅在技能文件或清单变化时
  重新加载，外部目录变化仍能及时反映。
- 插件技能贡献变化会生成新键；`onPluginsChanged` 和技能启停/卸载会清空缓存；同时保留少量
  最近使用的运行时（上限 8，按最近使用淘汰），避免实例无限增长。
- 新增测试 `apps/desktop/src/main/skills/skill-service.test.ts`：重复 `list()` 复用同一运行时
  （只 reload 一次）、新增技能文件后可见、不同 cwd 运行时不串用、插件技能路径变化后重新加载、
  启停变化后缓存失效并立即生效。

### 4.4 蜂群推送改为单监听器分发

- 文件：`apps/desktop/src/preload/apis/agent-swarm.ts`
- 每个 `ipcRenderer` 使用一个模块级 `WeakMap` 单例 dispatcher；订阅时只把
  `subscriptionId -> handler` 写入 Map，事件通道只注册一个监听器并按 `subscriptionId` 分发。
- 取消订阅时删除对应 handler、在无订阅者时移除 IPC 监听器，并继续调用
  `astravia:agent-swarm:unsubscribe`（调用失败时忽略拒绝，避免产生未处理拒绝）；
  重复 dispose 不会重复注销或误删其他订阅。
- 新增测试 `apps/desktop/src/preload/apis/agent-swarm.test.ts`：多个订阅共享 1 个监听器、
  按 `subscriptionId` 分发、非法 payload 忽略、释放后监听器数量归零、同一 ipc 重复创建 API 仍共享分发器。

### 4.5 缓存插件注册表读取

- 文件：`apps/desktop/src/main/plugins/plugin-catalog.ts`
- 增加进程内 `pluginRegistryCache`，`listPlugins()` 等读取路径复用解析后的注册表；
  所有 `writePluginRegistry` 写入（即使写入抛错也会在 `finally` 丢弃缓存）以及
  `broadcastPluginsChanged` 都会使缓存失效，安装、卸载、启停、授权与重载后仍读取到最新数据。
- 新增与既有插件安装/重载/系统目录测试一起验证，共 3 个测试文件 18 项通过。

## 5. 验证结果

- 定向测试：
  - `apps/desktop/src/main/abilities/open-marketplace/open-marketplace-service.test.ts`：38 项通过
    （需使用临时 node_modules 目录联接与临时 Vitest 配置，结束后已移除）。
  - `apps/desktop/src/main/plugins/plugin-system-catalog.test.ts`：6 项通过。
  - `apps/desktop/src/main/plugins/plugin-catalog-install.test.ts`、`plugin-catalog-reload.test.ts`：12 项通过。
  - `apps/desktop/src/main/skills/skill-service.test.ts`：3 项通过。
  - `apps/desktop/src/preload/apis/agent-swarm.test.ts`：2 项通过。
  - `apps/desktop/src/renderer/domains/agent-swarm/useLiveSwarmSessions.test.tsx`：5 项通过。
- 静态检查：`bun run check:quick -- <改动文件>` 通过。
- 类型检查：桌面端 TypeScript 检查通过（使用仓库约定入口）。
- 文档关键词检索：按约束对 `docs/performance/` 做大小写不敏感禁用词检索，结果 0 命中。

## 6. 未验证项与剩余风险

- 未在真实 Electron 正式版/开发实例上复测主进程 `main loop blocked` 间隔与单次阻塞时长；
  上述收益为源码级根因修复与单元/集成测试结论，尚无新版本实机 profile 数据。
- 首次启动或缓存为空时，活动市场目录仍会执行一次同步校验扫描；本次只消除重复扫描，
  没有改变首次校验的同步实现。
- `mcpSetupStatus()` 仍会读取状态文件和各项安装后标记文件（用于及时反映用户完成安装步骤），
  只是不再重复遍历整个市场快照目录。
- 技能快路径仍会遍历技能目录元数据生成指纹；相较完整读取与解析技能正文已明显变轻，
  但技能数量极多时仍有可观察的异步 I/O 开销。
- 插件注册表缓存依赖进程内写入路径主动失效；若外部进程直接改写 `plugins-manifest.json`，
  需要重启应用或触发插件变更广播后才能看到。
- 外部插件高频请求导致的错误日志同步写入仅做了评估，本轮未改动日志行为与 IPC 语义。
