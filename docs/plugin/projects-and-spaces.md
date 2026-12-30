# 项目与工作空间

让插件知道用户有哪些项目、项目分在哪个工作空间、某个目录属于哪个项目。需要权限 `projects.read` 与 Plugin API `^2.23.0`。

## 先分清几个概念

| 概念 | 是什么 | 在接口里 |
| --- | --- | --- |
| **项目** | 用户加进侧边栏的一个**文件夹**，本机或 SSH 远程。Agent 在里面读写文件、跑命令 | `ctx.projects`，用 `cwd` 标识 |
| **工作空间** | 项目的**分组**，例如「工作」「个人」。用户在侧边栏底部切换，只影响看到哪些项目，不对应磁盘上的文件夹 | `ctx.spaces`，用 `id` 标识 |
| **会话** | 项目里的一次对话，有自己的工作目录 | `ctx.conversation`、`useActiveConversation()` |

它们的关系是：**工作空间 → 项目 → 会话**。一个项目只属于一个工作空间；没有分配过的都在主空间（`id` 为 `"main"`），主空间始终存在。

容易混淆的地方：

- **工作空间不是「工作区视图」。** `registerWorkspaceView` 里的 workspace 是插件的一整页界面，`fileExplorer.getWorkspaceRoots()` 是文件面板当前的根目录，都与工作空间无关。所以接口里叫 `space`。
- **工作空间没有路径。** 要找文件夹，先找到项目。
- **默认的「对话」不是项目。** 用户没选项目就开始聊天时，会话在一个默认目录里，它不在 `list()` 里，`resolve()` 返回 `null`。
- **会话目录不一定等于项目目录。** 会话可能运行在 Git worktree（例如 `<项目>/.astravia/worktrees/…`）。不要自己比较路径，用 `resolve()`。

## 读取项目

```ts
const projects = await ctx.projects.list();
// [{ cwd: "/Users/me/code/shop", name: "官网商城", location: "local", archived: false, spaceId: "main" }]

await ctx.projects.list({ spaceId: ctx.spaces.getSelected().id }); // 只要当前工作空间的
await ctx.projects.list({ includeArchived: true });                // 连同已归档的
```

| 字段 | 说明 |
| --- | --- |
| `cwd` | 项目目录的绝对路径，也是唯一标识。SSH 项目形如 `ssh://<主机 id>/srv/app`。当成不透明字符串比较，不要自己拼接或改写 |
| `name` | 侧边栏显示的名称，不会为空，可能重复 |
| `location` | `"local"` 或 `"ssh"`。只支持本机的功能先判断它 |
| `archived` | 用户已归档；缺省不返回 |
| `spaceId` | 所属工作空间 |

`cwd` 可以直接传给其他接口，**但各自的权限照常检查**——知道项目在哪，不等于能读里面的文件：

| 想做的事 | 用法 | 另外需要 |
| --- | --- | --- |
| 在项目里新建会话 | `ctx.conversation.createSession(cwd)` | `agent.session.write` |
| 读写项目文件 | `ctx.fs.*` | `fs.read` / `fs.write` |
| 在项目里跑命令 | `ctx.command.run(file, args, { cwd })` | `agent.command.run` |

## 目录属于哪个项目

```ts
const project = await ctx.projects.resolve(cwd); // 项目本身、子目录、worktree 都能认出来
if (!project) return;                            // 普通对话，或不在任何项目里
```

一个项目嵌在另一个项目里时，返回最内层的那个。

## 读取工作空间

```ts
const spaces = await ctx.spaces.list();   // [{ id: "main", name: "主空间", isMain: true }, …]，主空间在最前
const current = ctx.spaces.getSelected(); // 用户现在看着的
```

> **「用户现在看着的空间」不等于「任务所属的空间」。** 后台任务、工具处理函数运行时，用户可能已经切走。这时用 `(await ctx.projects.resolve(会话目录))?.spaceId`，不要用 `getSelected()`。

## 订阅变化

```ts
ctx.projects.onDidChange(() => void reload());        // 增删、改名、归档、移到别的空间
ctx.spaces.onDidChange(() => void reload());          // 空间增删、改名、排序
ctx.spaces.onDidSelect((space) => setFilter(space.id)); // 用户切换空间
```

前两个只告诉你「变了」，请重新调用 `list()`。返回的 `Disposable` 在插件停用时会自动释放。

## 给项目或空间保存数据

用 `ctx.storage`，以 `cwd` 或空间 `id` 为键：

```ts
type SiteByProject = Record<string, { site: string }>;
```

- **文件夹移动或改名后会被当成新项目**，旧数据对不上。请允许用户重新选择，不要自动删除找不到的记录。
- 空间改名不影响 `id`；用户删除空间后，里面的项目回到主空间。

## 做一个项目选择

宿主不提供现成的选择器，各插件的界面差别太大。数据够用：按 `spaces.list()` 分组，把 `projects.list()` 按 `spaceId` 归进去；重名的项目用 `cwd` 区分。

用户要选的文件夹**不在**项目列表里时，用 [`ctx.fs.pickDirectory`](./conversation-and-agent.md#让用户选择目录或文件)。

## 目前不提供

新建、移动、归档、移除项目，以及切换工作空间。有真实场景请提出来。
