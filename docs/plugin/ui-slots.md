# UI 扩展点

`ctx.ui` 提供 UI 注册点（消息卡片另见 [message-cards.md](./message-cards.md)）。每个注册都返回 `Disposable`（`{ dispose() }`）；插件卸载时宿主会统一处置，无需手动调用。

> 所有 slot 组件经 Module Federation 与宿主共享 React 单例，可直接用 hook、直接传组件实例。注意[顶层 JSX 陷阱](./styling-and-pitfalls.md#module-federation-顶层-jsx-陷阱)。

会话页相关 slot（活动 Tab、输入栏 toggle、Turn 卡）支持 **`scope_use`**：**fail-closed**——未声明或空数组 = **任何对话场景都不显示**；声明后仅在列出的场景出现（如 `["project", "conversation"]`）。场景 slug 见 [conversation-and-agent.md](./conversation-and-agent.md#scope_use按对话场景限定工具出现范围)。

## 全局通知 notify

向宿主右下角全局 Toast 推送一条通知，**无需权限**。用于把失败原因暴露给用户（比只写红字 / `console.error` 更可操作）。

- 权限：无
- 传入 `error` 时：variant 默认 `error`、Toast **不自动消失**，并提供 **「复制堆栈」** 一键复制（含 `pluginId@version`、Error.stack / 序列化详情）；同时 `console.error` 一份便于 DevTools
- `error` 是 `ctx.ai` 抛出的模型配置错误时（见 [ai](./ai.md#模型配置错误pluginaierror)），改为 `warning`，在 `message` 下补一行原因，按钮换成去设置模型；同一插件的同类提示还在屏幕上时原地更新，不叠加

- React 组件拿不到 `ctx`：在 `activate` 里把 `ctx.ui.notify` 存到模块变量再调用

```ts
interface PluginNotifyOptions {
  message: string;                 // 用户可见摘要（必填）
  title?: string;                  // 默认插件展示名
  variant?: "info" | "success" | "warning" | "error";
  error?: unknown;                 // 有则附加「复制堆栈」
  durationMs?: number;             // 0 = 手动关闭；有 error 时默认 0
  system?: boolean;                // 应用不在前台时另发系统通知，需要 notifications.system
  openView?: { viewId: string; params?: Record<string, string> }; // 点击后打开本插件的整页视图
  modelSettingsAction?: () => void; // 插件自己选的模型失效时，「更换模型」按钮打开的位置；不提供就没有按钮
}
```

### 更新与关闭

`notify` 返回一个句柄（Plugin API `^2.23.0`），用来原地更新进度，不会叠出一串提示：

```ts
const progress = ctx.ui.notify({ message: "正在扫描…", durationMs: 0 });
try {
  await scan((done, total) => progress.update({ message: `正在扫描 ${done}/${total}` }));
  progress.update({ message: "扫描完成", variant: "success", durationMs: 4000 });
} catch (error) {
  progress.update({ message: "扫描失败", error });
}
```

- `update` 没写的字段保持原值，所以**最后一次要写 `durationMs`**，否则 `0` 会让它一直留着
- 用户已经关掉时 `update` 返回 `false`，不会重新弹出来；结果必须让用户看到时再调用一次 `notify`
- `close()` 主动收掉；插件停用时，没有自动消失的进度提示由宿主收掉，报错保留

### 系统通知

后台任务的结果，用户切走以后看不到应用内提示。加上 `system: true`，Astravia 不在前台时另发一条系统通知（权限 `notifications.system`，Plugin API `^2.23.0`）：

```ts
ctx.ui.notify({
  message: "acme.com 有 3 个页面掉出索引",
  variant: "warning",
  system: true,
  openView: { viewId: "main", params: { site: "acme", tab: "index" } },
});
```

- 应用内提示总会显示；用户正看着 Astravia 时不发系统通知
- 受用户的通知总开关控制，每个插件 10 分钟内最多 5 条，同一插件只保留最新一条。只通知用户需要处理的事，正常完成不必打扰
- `openView` 让系统通知和应用内提示的「查看」按钮打开你的整页视图；`params` 用法见 `ctx.ui.openWorkspaceView`。带 `error` 时按钮仍是「复制堆栈」
- 用 `update` 更新进度时不会再发系统通知，除非这次更新里也写了 `system: true`

### 在组件里使用

```tsx
// 模块级捕获，供预览 / 面板组件使用
let notify: import("@astravia-org/plugin-sdk").PluginUiApi["notify"];

function PptxPreview({ file }: PluginFilePreviewProps) {
  useEffect(() => {
    let cancelled = false;
    // 二进制预览优先 getUrl（见下文「大文件」），勿默认 readBytes
    const load = async () => {
      const url = file.getUrl();
      const bytes = url
        ? await (await fetch(url)).arrayBuffer()
        : await file.readBytes();
      return parse(bytes);
    };
    load()
      .then((_result) => {
        if (cancelled) return;
        // setSlides(_result) …
      })
      .catch((err) => {
        if (cancelled) return;
        notify({
          message: "无法解析此 PPTX 文件",
          error: err, // 用户可点「复制堆栈」
        });
      });
    return () => {
      cancelled = true;
    };
  }, [file]);
  // ...
}

export default definePlugin({
  activate(ctx) {
    notify = ctx.ui.notify;
    ctx.ui.registerFilePreview({ extensions: ["pptx"], component: PptxPreview });
  },
});
```

**何时必须 notify（推荐规范）**

| 场景 | 做法 |
| --- | --- |
| 读文件 / 解析 / 网络 / 外部库失败 | `notify({ message: 用户可读摘要, error })`，UI 仍可显示简短失败态 |
| 权限 / 配置缺失 | `warning` + 可引导 `openPluginSettings()`（若适用） |
| 纯成功反馈 | 可选 `variant: "success"`，短 `durationMs` |
| 可预期的空态（无数据） | **不要**当错误 notify，用组件内 empty UI |

禁止：只 `catch (() => setError("失败"))` 且不传 `error`——用户与 agent 都无法拿到堆栈。

## 全局浮层 registerGlobalSlot

在 App 根部渲染一个组件（全局浮层 / 对话框 / 常驻 UI）。

- 权限：`ui.slot.global`（缺权限 **warn+noop**）
- 组件：**零 props，自包含**。

```tsx
ctx.ui.registerGlobalSlot({ id: "panel", component: MyPanel });
```

```ts
interface PluginGlobalSlotContribution {
  id: string;                  // 插件内唯一；宿主命名空间化为 `${pluginId}:${id}`
  component: ComponentType;    // 零 props
}
```

典型用途：设置缺失引导弹窗、全局悬浮工具。一个插件可注册多个。

## 工作区视图 registerWorkspaceView

贡献一个**整页 surface**，与内置的「自动化」「知识库」同级：宿主给它一条自己的路由
`/workspace/<pluginId>/<viewId>` 和一个侧边栏导航入口，打开后整个内容区都归插件。

- 权限：`ui.slot.workspace-view`（缺权限 **warn+noop**）
- 导航入口默认落在侧边栏的「更多」收纳里；用户可以拖动排序，也可以 **pin 到左上方置顶区**（含「新会话」最多 5 个），布局按 key 持久化
- 组件收到 `{ pluginId, viewId }`，一个组件可以服务多个注册
- `icon` 是 **iconify class 字符串**（如 `"icon-[solar--widget-4-linear]"`），不是 ReactNode——宿主要把它渲染进自己的导航按钮，并按 key 持久化布局
- **图标 class 必须由你自己的 CSS 生成**：宿主只是把字符串挂到按钮上，Tailwind 只生成它扫得到的字面量，而你的源码不在宿主扫描范围内——漏了这步导航项就是个空格子，且不会有任何报错。在插件的 CSS 里加一行 `@plugin "@iconify/tailwind4";`（并把用到的图标集如 `@iconify-json/mdi` 装成 devDependency），规则会连同内联 SVG 一起进入 `dist/style.css`，宿主激活插件时加载。另外图标名要在图标集里**真实存在**：例如 solar 没有任何 git 图标，写 `solar:git-branch-bold` 同样是空格子
- **不写 `icon` 就用插件自己的 Logo**：宿主回落到 `plugin.json` 的 `icon`。包内图片（`svg` / `png` / `webp` 等）默认按主题前景色 mask 成**单色**，因此自带图形的插件不必去图标集里找一个近似的；Iconify 名照常当 class 用。两者都不存在时才落到宿主默认图标
- **`iconTint: false` 保留原图色彩**：导航项改用 `<img>` 渲染。选之前先掂量：入口只有 16px、与内置单色图标并排，且固定色彩无法跟随主题——深色 logo 会在深色侧边栏里消失。**只对彩色 logo 有意义**：单色图形 tint 后反而更清晰统一，而整块不透明的彩色图 tint 后会糊成一个纯色块。对 Iconify class 图标无效（它们始终跟随主题色）
- **`sidebar: false` 不占导航位**：视图只出现在「设置 → 更多选项」，宿主在设置壳内打开它（两层侧栏保留，切换其它插件页面是一次点击）。配置页、安装引导、诊断台这类「装完就不常回来」的 surface 应该选它——侧边栏是用户自己策划的稀缺空间，每个插件都常驻一格，会把用户真正高频的入口挤进收纳菜单


```ts
interface PluginWorkspaceViewContribution {
  id: string;                       // 插件内唯一；进 URL，故限 [a-z0-9][a-z0-9._-]*
  label: string;                    // 侧边栏文案，支持 %catalogKey%
  icon?: string;                    // iconify class 字符串
  iconTint?: boolean;               // 图片图标是否按主题色染成单色，缺省 true
  description?: string;             // 导航项 tooltip
  badge?: PluginNavBadge;           // 导航项角标，见下
  component: ComponentType<PluginWorkspaceViewProps>;
  navOrder?: number;                // 同一插件内多个视图的排序
  sidebar?: boolean;                // 是否占侧边栏导航位，缺省 true；false = 只在设置 → 更多选项
}
```

```tsx
ctx.ui.registerWorkspaceView({
  id: "board",
  label: "%view.board.label%",
  icon: "icon-[solar--widget-4-linear]",
  badge: { kind: "beta" },
  component: BoardView,
});

// 程序化跳转到自己的视图
ctx.ui.openWorkspaceView("board");
```

### 打开到指定内容

需要 Plugin API `^2.23.0`。从卡片、通知或工具结果跳到视图里的某一项时带上 `params`：

```tsx
ctx.ui.openWorkspaceView("board", { params: { site: "acme", tab: "audit", issue: "AUD-12" } });

function Board({ params = {} }: PluginWorkspaceViewProps) {
  const site = params.site; // 用户直接点侧边栏进来时没有参数，按首页处理
}
```

- 参数写在地址里，**前进后退会恢复到当时的内容**；视图已经打开时只更新 `params`，不重新挂载，内部状态还在
- 想让视图内的切换也能后退，就在视图里再次调用 `openWorkspaceView`，以 `params` 为准渲染，不要另存一份状态
- 只收字符串，最多 32 项，键不超过 64、值不超过 2048 个字符。只放标识，大对象放 `ctx.storage`；**不要放密钥**
- `params` 可能来自更早的版本或已删除的数据，找不到对应内容时要有兜底
- `sidebar: false` 的视图在设置里打开，同样能收到参数

### 导航项角标

```ts
type PluginNavBadge =
  | { kind: "beta" }                                   // 宿主预置，见下
  | { kind: "text"; text: string; tone?: PluginNavBadgeTone }
  | { kind: "count"; count: number; tone?: PluginNavBadgeTone }
  | { kind: "dot"; tone?: PluginNavBadgeTone };

type PluginNavBadgeTone = "default" | "accent" | "warning" | "danger";
```

- `beta` 是**宿主预置**：渲染成与内置「知识库」一模一样的 Beta 标识，文案由宿主按当前语言给出，插件不必自己把 "Beta" 翻译一遍
- `text` 支持与 `label` 相同的 `%catalogKey%` 目录解析；解析后为空则不出角标
- `count` 超过 99 显示 `99+`，**归零时角标消失**（挂一个「0」比没有更糟）
- `tone` 只能从上述语义值里选，宿主映射到自己的主题色——插件给不了原始色值，角标因此始终与内置导航项一致

运行时更新用 `setWorkspaceViewBadge`，**不要靠重新注册**——那会让整个整页 surface 重挂载，未读数变一下就丢掉视图内部状态：

```ts
ctx.ui.setWorkspaceViewBadge("board", { kind: "count", count: unread });
ctx.ui.setWorkspaceViewBadge("board", { kind: "dot", tone: "warning" });
ctx.ui.setWorkspaceViewBadge("board", null); // 清掉
```

认不出的角标（未知 `kind`、空文本、非有限数）一律当作「没有角标」，不会让视图注册失败。

### 接管宿主页头 setWorkspaceViewHeader

宿主页头（窗口顶部那条）在工作区视图路由上照常渲染，缺省显示应用名。插件如果再画一条
自己的顶栏，用户看到的就是两条叠在一起。`setWorkspaceViewHeader` 让视图把自己的标题与
工具栏**搬进**那条栏：

```tsx
useEffect(() => {
  ctx.ui.setWorkspaceViewHeader("board", {
    hideTitle: true,                 // 收掉宿主标题，自己在 left 里写
    left: <BoardTitle keyword={keyword} onKeywordChange={setKeyword} />,
    right: <BoardActions busy={busy} onCreate={create} />,
  });
});
useEffect(() => () => ctx.ui.setWorkspaceViewHeader("board", null), []);
```

- 权限：`ui.slot.workspace-view`（与注册同一个）；视图未注册时 **warn+noop**
- 只在**该视图自己的路由**上生效；用户切走后页头自动回到宿主标题，不需要手动撤销
- 这是**实时 setter**，不是一次性注册：`left` / `right` 是普通 ReactNode，闭包里的状态变了
  就重新推一次（放在没有依赖数组的 effect 里最省心）。宿主在插件自己的 i18n 目录与 CSS
  `@scope` 内渲染它们，`useTranslation()` 和插件的 Tailwind 类照常可用
- 节点必须带 `no-drag`：整条页头是窗口拖拽区，不摘出来的话输入框和按钮点不动
- 视图注销、插件停用或重载时，接管会被宿主自动撤下
- 页头本身**不会**被移除：它同时是窗口拖拽区与 macOS 红绿灯安全区，还挂着侧边栏展开
  按钮。这个 API 是「占用它」，不是「换掉它」
- `immersive: true` 让页头**浮在视图之上**而不是把视图往下推：视图占满全高，顶端约
  44px 处在透明页头条下方（拖拽、红绿灯、侧边栏展开按钮照常工作在最上层）。适合门面
  从窗口第一像素开始的沉浸式整页；页头里放了 `left`/`right` 工具栏时不要开——工具栏
  会压在内容上

### 感知侧边栏 useSidebarState

沉浸式页头有个绕不开的副作用：侧边栏收起时，宿主会在页头左上角长出「展开侧边栏」
按钮，压在视图自己画的那一带上。视图要让位，就得知道侧边栏此刻什么形态。

```tsx
import { useSidebarState } from "@astravia-org/plugin-sdk";

function Hero() {
  const { collapsed, narrow, visible } = useSidebarState();
  // 侧边栏不在位 = 宿主页头有展开按钮占着左上角，标题往右让 36px
  return <h1 style={{ paddingLeft: visible ? 0 : 36 }}>设计画廊</h1>;
}
```

- `collapsed`：用户手动收起了侧边栏。窄屏下这一位仍只反映用户意愿
- `narrow`：窗口窄到侧边栏改走悬浮覆盖，不再占据左侧一栏
- `visible`：侧边栏此刻是否实际占着左边那一栏，等价于 `!collapsed && !narrow`。
  多数自适应只需要这一位

拿不到 hook 的地方（`activate()` 内、工具处理器、命令式绘制的画布）用命令式的一对：

```ts
const state = ctx.ui.getSidebarState();
const sub = ctx.ui.onSidebarStateChanged((next) => redraw(next.visible));
// 插件失活时宿主会兜底摘掉监听，但自己持有生命周期的地方仍应显式 sub.dispose()
```

回调按值去重，拖窗口不会把它打成回调风暴——只有三元组真的变了才通知。无需权限：
这是纯布局信息，不含任何用户数据。

- `width`：侧边栏占位时的实际宽度（随用户拖动变化），不占位时为 0。插件内部的二级侧栏要与宿主侧栏等宽时读它；
  宽度变化同样会触发 `onSidebarStateChanged`

需要主动收起或展开侧边栏（例如整页工作区自带导航、进入时把宿主侧栏让出来）时，申请
`ui.sidebar.control` 权限后调用：

```ts
ctx.ui.setSidebarCollapsed?.(true);   // 收起；false 为展开
```

效果与用户点收起 / 展开按钮相同，用户之后仍可自行切换。离开视图时如需恢复，自己记住进入前的
`getSidebarState().collapsed`。旧宿主没有这个方法，用 `?.` 调用即可降级。

**纯视觉自适应优先用 CSS**：宿主把同一份状态挂在整帧根节点上，插件不必订阅、不必
重渲染：

```css
:root [data-sidebar-visible="false"] .my-hero { padding-left: 36px; }
```

可用属性：`data-sidebar-collapsed` / `data-sidebar-narrow` / `data-sidebar-visible`，
值恒为 `"true"` / `"false"`。

**该用哪个插槽**

| 场景 | 用 |
| --- | --- |
| 跨会话、跨项目的工作台（看板、控制台、仪表盘） | **工作区视图** |
| 绑定当前对话的辅助面板 | [活动 Tab](#活动面板-tab-registeractivitytab) |
| 全局浮层 / 对话框 | [全局浮层](#全局浮层-registerglobalslot) |

**与面板类插槽的关键差别**：工作区视图**独占内容区**，所以它可以（也应该）自带
滚动容器，不受「面板内禁止 viewport 级浮层」的约束。但它仍在宿主窗口内——不要覆盖
宿主 chrome（侧边栏、标题栏）。页面级 header 优先用
[`setWorkspaceViewHeader`](#接管宿主页头-setworkspaceviewheader) 搬进宿主那条栏，
而不是在内容区里再画一条。

插件被禁用时，它的导航入口消失；用户如果正停在该路由上，宿主会把他送回首页。
持久化的侧边栏布局按 key 保留，插件装回来后位置复原。

示例：`packages/plugins/externals/kanban`。

## 文件预览 registerFilePreview

按**文件扩展名**贡献预览组件，渲染在活动面板的文件预览区。

- 权限：`ui.slot.file-preview`（缺权限 **warn+noop**）
- **优先级=仅补空白**：内置已支持的扩展名（image / audio / pdf / docx / markdown / json / 常见文本）插件**抢不到**；只有内置不认、本会掉进文本兜底的扩展名才查插件注册表，**首个匹配胜**。
- 组件收到 `file` prop —— 宿主**不**预读、不替你猜编码。
- **布局边界（面板内）**：预览组件必须把 UI 限制在预览壳内。禁止 `fixed` / 视口级定位、禁止超高 `z-index` 抢宿主 chrome、禁止 `createPortal` 到 `document.body`。面板内浮层用根节点 `relative` + 子节点 `absolute`。全局浮层走 [`registerGlobalSlot`](#全局浮层-registerglobalslot)；错误/提示走 [`notify`](#全局通知-notify)。宿主会对 file-preview 壳做 fixed containing block + overflow 裁剪作为兜底——**仍须按规范写**。细则与正反例见 [styling-and-pitfalls.md → 面板类 slot 布局边界](./styling-and-pitfalls.md#面板类-slot-布局边界禁止-viewport-级浮层)。

```ts
interface PluginPreviewFile {
  path: string | null;
  name: string;
  extension: string;       // 小写、不含点
  mime: string;
  size: number;            // 字节；未知时可能为 0——不要假定很小
  readText(): Promise<string>;
  readBytes(): Promise<ArrayBuffer>;
  getUrl(options?: { mediaKind?: "audio" | "video" }): string; // Range 流式 URL
  /** 磁盘变更时回调（防抖）；无真实 path 时为 no-op。返回 Disposable。 */
  watch(listener: () => void): Disposable;
  /** 本地音频元数据（标题/封面等）；不支持时返回 null。 */
  getAudioMetadata?(): Promise<PluginAudioMetadata | null>;
}
```

```tsx
ctx.ui.registerFilePreview({ extensions: ["svg"], component: SvgPreview });
```

完整示例见 `packages/plugins/presets/svg-viewer`、`media-viewer`、`office-viewer`。

### 内容访问：三种 API 怎么选

| API | 适用 | 宿主行为 / 限制 |
| --- | --- | --- |
| **`getUrl()`** | **二进制 / 可能偏大 / 媒体 / 可流式解析**（PDF、Office zip、音视频、大图） | 返回 `astravia-media://…`（或远程 url）。**支持 Range**；`fetch(url)` 或交给原生 `<audio>`/`pdf.js` 等。**无整文件 10MB 封顶**（相对 IPC 全量读）。 |
| **`readBytes()`** | 仅当库**必须**拿到完整 `ArrayBuffer` 且你已接受体积风险 | 经 IPC 全量读盘。**硬上限约 10MB**——更大直接抛错（如 `File too large to preview (>10 MB)`）。base64 往返，内存与序列化成本高。 |
| **`readText()`** | 明确的小文本（svg 源、json、轻量 xml） | 同样走 IPC；**大文本同样不适合**。 |

**Agent / 作者硬规则（文件预览插件不要敷衍）**

1. **默认按「用户可能打开几十 MB～上百 MB」设计**，不要只拿 100KB 样例验收。
2. **能流式就流式**：优先 `const url = file.getUrl()`，再 `fetch(url)` / 交给支持 URL 的引擎。官方 `office-viewer` 模式：

   ```ts
   async function fetchFileBytes(file: PluginPreviewFile): Promise<ArrayBuffer> {
     const url = file.getUrl();
     if (!url) return file.readBytes(); // 仅 url-only 兜底
     const res = await fetch(url);
     if (!res.ok) throw new Error(`HTTP ${res.status}`);
     return res.arrayBuffer();
   }
   ```

3. **禁止**无脑 `readBytes()` 当唯一路径，然后 catch 成一句「无法解析」——大文件会先撞 10MB 墙，用户只看到含糊失败。
4. 若格式**必须**整包进内存（如整 zip 解压）：
   - 仍优先 `getUrl` + `arrayBuffer()`（绕开 IPC 10MB）；
   - 读 `file.size`：过大时**提前**友好提示（可给阈值，如「超过 N MB 仅支持元数据/前几页」），不要等 OOM；
   - 无法支持的巨大文件：组件内说明 + `notify({ message, error 或 说明 })`，**不要静默挂死**。
5. **加载态 / 取消**：`useEffect` 里 `cancelled` 标志；卸载后不 `setState`；长时间解析显示 loading，必要时分片/只解析需要的部分（如 pptx 只读 `ppt/slides/*`，不必把整包图片解码进 UI）。
6. **媒体类**（音/视频）直接用 `getUrl({ mediaKind })` 作 `src`，**禁止** base64 塞进内存。
7. 失败一律带原始错误：`notify({ message: "…", error })`（见 [notify](#全局通知-notify)）。

### 反例与正例

```tsx
// ❌ 敷衍：一律 readBytes，无 size 意识，吞错误
file.readBytes().then(parse).catch(() => setError("失败"));

// ✅ 优先流式 URL；大文件友好；错误可复制堆栈
const url = file.getUrl();
const bytes = url
  ? await (await fetch(url)).arrayBuffer()
  : await file.readBytes();
```

若引擎支持 URL/Range（PDF.js 等），**连整包 arrayBuffer 都可省**：

```tsx
// ✅ 最佳：引擎自己拉流
pdfjs.getDocument({ url: file.getUrl() });
```

## 活动面板 Tab registerActivityTab

向活动面板注册一个 tab。

- **`order` 决定默认排位**（越小越靠前，缺省 100 即排在全部内置之后）。内置取值可作标尺：文件 0、批量 10、浏览器 15、计划 18、待办 20、后台任务 30。宿主把下限钳到 10，「文件」永远第一；用户拖出来的顺序优先于它
- 权限：`ui.slot.activity-tab`（注册 **warn+noop**；`openActivityTab` / `setActivityTabVisible` **抛错**）
- **`scope_use` fail-closed**（必写，否则任何场景不显示）
- **默认注册即上栏**（`initiallyVisible` 缺省 `true`）。声明 `initiallyVisible: false` 表示「出现条件我自己管」：注册只入池，之后用 `setActivityTabVisible` 静默上栏/下栏（如 git 只在仓库目录上栏、工作台跟随输入栏 toggle），或用 `openActivityTab` 上栏并抢焦点打开（如图像生成完成后跳到历史）
- 显隐记录按 **会话 cwd** 持久化（ADR-0026）：插件表过态就听插件的，没表过态才看 `initiallyVisible`。用户随时可用减号手动隐藏
- 插件禁用时 tab 隐藏，重新启用可回来
- **默认按访问驻留**：首次激活后进入宿主的 warm LRU，切换时保留组件状态与 DOM；每个面板最多保留 2 个非活动 warm tab，超出的旧 tab 在浏览器空闲阶段淘汰。`retention: "active-only"` 可关闭驻留，`retention: "pinned"` 表示只要贡献可用就不参与淘汰。当前活动和浮动 tab 始终驻留。
- **布局边界（面板内）**：与 file-preview 相同——UI 留在 Tab 面板矩形内，禁止 viewport 级 `fixed` / 超高 z-index / portal 到 `document.body`。全局浮层用 `registerGlobalSlot`，Toast 用 `notify`。见 [styling-and-pitfalls.md → 面板类 slot 布局边界](./styling-and-pitfalls.md#面板类-slot-布局边界禁止-viewport-级浮层)。

```ts
interface PluginActivityTabContribution {
  id: string;
  label: string;              // 可用 %catalogKey%（见 i18n）
  icon?: ReactNode;              // 省略时用插件自己的图标
  component: ComponentType;   // 零 props
  scope_use?: readonly ConversationScenario[]; // fail-closed
  initiallyVisible?: boolean;  // 缺省 true：注册即上栏；false = 出现条件由插件自己驱动
  retention?: "active-only" | "warm" | "pinned"; // 缺省 warm
  /** @deprecated true=pinned，false=active-only */
  keepAliveWhenAvailable?: boolean;
}
```

```tsx
ctx.ui.registerActivityTab({
  id: "stats",
  label: "%tab.label%",
  icon: <StatsIcon />,
  component: StatsPanel,
  scope_use: ["project", "conversation"],
});
```

组件零 props。**面板作用域用 `useActivityTab()` 取 cwd**，不要用 `useActiveConversation().cwd` 代替（项目详情页面板 cwd 是项目的，活动会话可能属于别的项目）：

```tsx
import { useActivityTab } from "@astravia-org/plugin-sdk";

function StatsPanel() {
  const { cwd, active } = useActivityTab();
  // warm/pinned 会保留组件；昂贵的轮询或动画应在 active=false 时主动暂停。
  // ...
}
```

### openActivityTab

```ts
ctx.ui.openActivityTab(tabId, options?: { width?: number | "max"; cwd?: string });
```

编程方式 attach（如需）并激活本插件某个 tab；`width: "max"` 尽量拉满（宿主仍 clamp）。载荷经插件自己的内存状态传递。缺省作用于宿主当前显示的会话；tool handler 与后台任务应传入触发会话的 `cwd`，避免异步执行期间用户切换前台后串写到别的项目。

```ts
ctx.ui.openActivityTab("preview", { width: "max", cwd: session.cwd });
```

`width` **只在该 tab 首次 attach 时生效**：tab 已 attach 的重复调用（含 reload/热更新导致的 `activate()` 重放）只做激活，不会覆盖用户手动拖出的面板宽度。

示例：`packages/plugins/presets/git`、`externals/mobile-ui-preview`。

### setActivityTabVisible

```ts
ctx.ui.setActivityTabVisible(tabId, visible: boolean, options?: { cwd?: string });
```

只把 tab 放进/移出目标会话的标签栏，**不激活、不展开面板**——「它现在该不该在栏里」，而不是「用户此刻要看它」。`cwd` 的缺省与显式目标语义同 `openActivityTab`。这是插件表达自己出现条件的地方：

```ts
// git：只在 git 工作区里上栏。conversation.on 订阅后会立刻回放一次
// conversation-changed，所以不用等下次切会话。
ctx.conversation.on((event) => {
  if (event.type !== "conversation-changed") return;
  const { cwd } = event.conversation;
  if (!cwd) return;
  void isInsideGitWorkTree(ctx.command, cwd).then((inRepo) =>
    ctx.ui.setActivityTabVisible("changes", inRepo),
  );
});

// 插件工作台：跟随输入栏 toggle（硬隔离只负责关掉时藏起来，不会帮你上栏）。
ctx.ui.registerInputAction({
  id: "mode",
  hardIsolation: true,
  onToggle: (active) => ctx.ui.setActivityTabVisible("workbench", active),
  // ...
});
```

上栏记录按 cwd 持久化，所以**只需在条件变化时调用**；用户之后用减号手动隐藏的结果不会被重复调用覆盖。当前没有活动会话时是 no-op（无处记录），插件应在会话就绪后重新判定。异步判定要注意丢弃过期结果：写入落在**调用时**的活动会话上，探测期间切走了就别再写。

## 会话底部面板 registerBottomPanel

向会话页底部面板注册一个可打开的组件。

**和活动面板 Tab 怎么选**：活动面板在右侧、一个贡献只有一个实例，适合「看某个东西的当前状态」；底部面板横跨会话页下沿、可上下左右分屏、**同一个贡献可以开多个实例**，适合终端、日志跟随这类长驻的工作面。

- 权限：`ui.slot.bottom-panel`（注册 **warn+noop**）
- **`scope_use` fail-closed**（必写，否则任何场景都不出现）
- **注册只入池**，不直接渲染：用户从面板的「+」菜单开出实例。`order` 决定菜单里的位置（缺省 100，宿主把下限钳到 10，内置终端永远在前）
- **多实例**：缺省不限，`maxInstances: 1` 表示单例（开过一个之后菜单项禁用）
- **布局与结构按会话持久化**（分屏、比例、面板高度、哪些 tab 开着）。进程与组件状态不跨应用重启保活
- **折叠不卸载**：面板收起时组件仍然挂着，只是 `active` 变成 `false`；此时它的名字和状态点会以药丸的形式排在输入框下方。昂贵的轮询和动画应在 `active === false` 时主动暂停
- **布局边界（面板内）**：与 file-preview / activity-tab 相同——UI 留在自己的分格矩形内，禁止 viewport 级 `fixed` / 超高 z-index / portal 到 `document.body`。**关闭确认由宿主弹**，插件不要自己画对话框。见 [styling-and-pitfalls.md → 面板类 slot 布局边界](./styling-and-pitfalls.md#面板类-slot-布局边界禁止-viewport-级浮层)

```ts
interface PluginBottomPanelContribution {
  id: string;
  label: string;              // 「+」菜单里的名字，也是新实例的初始名；可用 %catalogKey%
  icon?: ReactNode;           // 省略时用插件自己的图标
  component: ComponentType;   // 零 props
  scope_use?: readonly ConversationScenario[]; // fail-closed
  order?: number;             // 缺省 100
  maxInstances?: number;      // 缺省不限
}
```

```tsx
ctx.ui.registerBottomPanel({
  id: "logs",
  label: "%panel.logs%",
  component: LogsPanel,
  scope_use: ["project", "conversation"],
});
```

### useBottomPanel

组件零 props，实例身份与控制面用 `useBottomPanel()` 取。**名字、图标、状态点都是命令式设置的**，不是「每帧返回 meta」——同一个贡献可以有多个实例，每帧 hook 拿不到实例身份。

```tsx
import { useBottomPanel } from "@astravia-org/plugin-sdk";

function LogsPanel() {
  const { instanceId, cwd, active, setMeta, setCloseGuard } = useBottomPanel();

  // 名字与状态点随运行情况变：空闲是灰点，活动是脉冲绿点。
  useEffect(() => {
    setMeta({ label: `logs — ${basename(cwd ?? "")}`, status: running ? "active" : "idle" });
  }, [cwd, running, setMeta]);

  // 有东西在跑时先让宿主问一句；空闲时把守卫撤掉，免得每次关都弹窗。
  useEffect(() => {
    setCloseGuard(
      running
        ? async () => ({ title: "还在跟随日志", message: "关闭会断开跟随。", destructive: true })
        : null,
    );
  }, [running, setCloseGuard]);
}
```

`setCloseGuard` 的裁决：`true` 直接关、`false` 取消、返回文案则请宿主弹一次确认。允许 async（真实判断常常要问后端）。**3 秒内给不出裁决按「需要确认」处理**，不会静默关掉——丢东西的方向必须是保守的。`reason` 为 `session-switch` / `app-quit` 时仍会调用守卫（给你收尾的机会），但返回值被忽略：退出流程上挂一个能阻塞的对话框会把用户卡住。

### 替用户开终端跑命令 openTerminal

脚本运行器、任务面板这类插件要让命令跑在真终端里时，不要自己用 `command.spawn` 拼一个输出视图：`useBottomPanel().openTerminal()` 让宿主在**本实例所在的格子**里开一个内置终端，把命令敲进用户的交互式 shell。终端的输入、颜色、进度条重绘、分屏、关闭前确认都由宿主负责，本地项目和 `ssh://` 远程项目都能用。

- 权限：`terminal.run`（缺权限**抛错** `Plugin permission denied: terminal.run`），并且面板本身要有 `ui.slot.bottom-panel`
- 需要 Plugin API `^2.8.0`
- 返回新终端的 `instanceId`；`revealInstance(instanceId)` 把它切回前台，终端已被用户关掉时返回 `false`，据此决定复用还是新开
- 命令只在终端**第一次**启动时敲一次。用户重开会话时宿主会恢复终端的布局和上次输出，但起的是新 shell，**不会**再敲一遍命令
- 命令跑完 shell 还在，用户可以接着按上箭头重跑或自己继续敲

```ts
interface PluginBottomPanelTerminalRequest {
  command: string; // 单行，不能含换行或其他控制字符，最长 4096 字符
  cwd?: string;    // 面板 cwd 本身或它下面的目录；省略即面板 cwd
  label?: string;  // 终端 tab 的名字；省略按目录名显示
}
```

```tsx
function ScriptsPanel() {
  const { cwd, openTerminal, revealInstance } = useBottomPanel();
  const running = useRef(new Map<string, string>()); // 脚本 → 终端 instanceId

  const run = (script: { key: string; dir: string; command: string }) => {
    const existing = running.current.get(script.key);
    if (existing && revealInstance(existing)) return; // 还开着就切过去，不重复启动 dev server
    running.current.set(script.key, openTerminal({ command: script.command, cwd: script.dir, label: script.key }));
  };
}
```

以下情况 `openTerminal` 抛错：缺 `terminal.run`；`cwd` 越出面板 `cwd`（或本地、远程混用、不是同一台主机）；命令为空、跨行或含控制字符；当前是本地会话而这台机器上没有终端支持。

## 输入栏按钮 registerComposerButton

在输入栏**模型选择器左侧**加一枚图标按钮。它是**动作**，不是开关：点一下执行 `onClick`，不参与工作集，也不会进 prompt decoration。悬停或键盘聚焦时弹一行提示卡，写清这个按钮做什么。

- 权限：`ui.slot.input-action`（与输入动作共用：两者都是输入区的一枚入口，不必为同一块区域讨两次授权；缺权限**抛错**）
- **`scope_use` fail-closed**：未声明/空数组 = 任何会话都不显示
- `hardIsolation` 插件未激活时它的按钮不出现（与活动面板标签卡同一口径）
- 点击时拿到**当下的**会话坐标：`{ sessionPath, cwd }`
- `canShowCard()` 可选：宿主在**要开卡的那一刻**问一次，返回 `false` 就不弹。动作已开始执行、按钮图标已换成进度（转圈之类）时返回 `false`，别让一张答非所问的卡压在输入框上。只问不订阅，插件不必为此重渲染宿主。

```ts
interface PluginComposerButtonContribution {
  id: string;
  label: string;
  description?: string;          // 提示卡里那一行说明；不写就不出卡
  icon?: ReactNode;              // 省略时用插件自己的图标
  disabled?: boolean;            // 变灰但仍可悬停读说明
  scope_use?: readonly ConversationScenario[];
  onClick(context: { sessionPath: string | null; cwd: string | null }): void;
  onOpenSettings?(): void;       // 提示卡右上角的「设置」入口
  canShowCard?(): boolean;       // 此刻允不允许弹卡；缺省允许
}
```

```tsx
ctx.ui.registerComposerButton({
  id: "polish",
  label: "%composer.polish.label%",
  description: "%composer.polish.description%",
  icon: <IconWand />,
  scope_use: ["conversation", "project"],
  onClick: ({ sessionPath }) => openPolishStage(sessionPath),
  onOpenSettings: () => openPolishSettings(),
});
```

和输入动作怎么选：需要「开/关一个模式、影响下一轮发送」用 `registerInputAction`；需要「点一下做一件事」用 `registerComposerButton`。

## 输入栏动作 registerInputAction


在 AI 输入栏下方加一个**开关型动作按钮**（toggle）。激活时，宿主在每次发送前调用 `decoratePrompt()`，把元数据和插件隐藏指令合并进外发 prompt。

- 权限：`ui.slot.input-action`（缺权限**抛错**）
- **`scope_use` fail-closed**；与 `requiresActiveTool` **取「与」**才显示

```ts
interface PluginInputActionContribution {
  id: string;
  label: string;
  icon?: ReactNode;              // 省略时用插件自己的图标
  defaultActive?: boolean;
  requiresActiveTool?: string;   // 仅当该 agent 工具在本会话激活时显示
  scope_use?: readonly ConversationScenario[];
  /** 见下文「插件贡献硬隔离」 */
  hardIsolation?: boolean;
  onToggle?(active: boolean): boolean | void;  // 返回 false 可否决激活
  decoratePrompt?(): {
    metadata?: Record<string, unknown>;
    instructions?: string[];
  } | void;
}
```

```tsx
ctx.ui.registerInputAction({
  id: "image-mode",
  label: "%action.imageMode.label%",
  icon: <IconImage />,
  scope_use: ["conversation", "project"],
  requiresActiveTool: "generate_image",
  onToggle: (active) => {
    if (active && notConfigured()) {
      showSettingsGuard();
      return false;
    }
  },
  decoratePrompt: () => ({
    instructions: ["Produce an actual image this turn by calling the appropriate plugin tool."],
  }),
});
```

### 软隔离 vs 硬隔离（内置对照）

- **图像生成（软）**：工具不因 toggle 关闭而剥离；插件通过 `instructions` 加强本轮图像意图。
- **知识检索（硬，宿主内置）**：未开 toggle 时本轮剥离 `kb-read` 工具。

### 插件贡献硬隔离 hardIsolation

`hardIsolation: true` 时（ADR-0041）：

- Toggle **默认关**时，该插件的 **tools / skills / MCP / systemPrompt 贡献**不进入 agent；**Activity Tab 也隐藏**。
- Toggle 打开后恢复贡献（宿主 `setContributionMode` + `reconfigureAgentPlugins`）。
- 可与清单 `contributionMode.hardIsolation` 联用（冷启动即 gate，见 [manifest](./manifest.md#contributionmode)）。
- **用户自建插件默认不要开**；模式型系统插件（如插件工作台）使用。

`requiresActiveTool`：badge 跟随工具 `scope_use`，避免工具被场景屏蔽时仍显示无效开关。

配套：`setPromptAttachment`（通用一次性 prompt 上下文胶囊）、`previewImage`（全屏图片预览）、`previewFile`（任意文件的全屏预览，支持本地绝对路径）——见 [conversation-and-agent 私有存储 API](./conversation-and-agent.md#插件私有存储-api)。

## 新会话上下文区 registerNewSessionContext

在**新会话页**输入框下方铺一块内容：用户接下来多半要用到的素材（风格库、模板墙、最近产物）。与 input-action 的分工——那是发送前的**开关**，这是发送前的**上下文**。

- 权限：`ui.slot.new-session-context`（缺权限 **warn+noop**）
- 上屏与否**由宿主裁决**，插件只负责被激活后渲染
- 同时有多个贡献上屏时，该区域顶部出 tabbar；只有一个时直接渲染内容

```ts
interface PluginNewSessionContextContribution {
  id: string;
  label: string;                 // tabbar 标题；只有一个贡献上屏时不展示
  icon?: ReactNode;              // 省略时用插件自己的图标
  activateWhen: PluginNewSessionContextActivation;
  width?: "input" | "wide";      // 默认 "input"
  render(context: PluginNewSessionContext): ReactNode;
}
```

```tsx
ctx.ui.registerNewSessionContext({
  id: "design-styles",
  label: "%tab.label%",
  // 选中本插件的设计师、或在输入框提到本插件的 skill 时上屏。
  activateWhen: { agents: ["designer"], skills: ["astravia-ui-design"] },
  // 画廊类内容压在输入框宽度里，每一项都会小到看不出风格。
  width: "wide",
  render: (context) => <DesignStyleLibrary context={context} />,
});
```

### 激活条件 activateWhen

**只能写本插件自己的东西**，填别人的 id 一律不生效。这条限制是故意的：否则插件 A 可以声明「只要用户选了 B 的专家我就上屏」，把别人的使用场景劫持过来。

| 字段 | 含义 |
| --- | --- |
| `agents` | 本插件在 manifest `agent.agents` 里声明的专家 id（**不带 `plugin:` 前缀**）。省略表示「本插件的任意专家」。 |
| `teams` | 把团队命中收窄到指定团队。团队本身按**成员**推导：队里有本插件贡献的角色就算相关，通常省略即可。 |
| `skills` | 本插件提供的 skill 名；用户在输入框里提到时命中。 |
| `mcpServers` | 本插件提供的 MCP server 名。 |

- 各字段取**并集**：任意一条命中即激活。
- **至少要声明一条**：全空等于「任何新会话都上屏」，那不是上下文区该有的行为，宿主直接抛错。
- 上屏顺序：选中目标（`target`）排在提及能力（`mention`）之前——选了设计师，设计资源就该是第一个 tab，而不是因为另一个插件装得早就抢到首位；同强度按插件 id 与注册顺序稳定排序。

> ⚠️ `teams` 当前按**宿主团队 id** 比对，而插件贡献的团队在宿主侧用的是推导 id，写 manifest 里的团队 id 匹配不上。要按团队激活，先靠成员推导（省略 `teams`）。

### 渲染上下文

`render` 拿到的对象是一个**会继续生长**的结构：按需解构，不要假定它只有这些键。

```ts
interface PluginNewSessionContext {
  target: { kind: "agent" | "team"; id: string; contributedId?: string } | null;
  mentionedAbilities: { skills: readonly string[]; mcpServers: readonly string[] };
  draft: string;          // 需 conversation.draft.read，未授予时恒为空串
  cwd: string | null;     // 未选择项目时 null
  composer: {
    attach(attachment: PluginPromptAttachment): void;
    insertText(text: string, options?: { position?: "start" | "end" }): void;
  };
}
```

- `target.contributedId`：目标由本插件贡献时，给出 manifest 里的那个 id。
- `draft` **只在本贡献处于激活状态时提供**——插件拿不到「用户随便打点什么」的全程流水。
- `composer.insertText` 始终是**插入**而非替换，免得抹掉用户已经打的内容；`position` 缺省 `"end"`（光标处），`"start"` 适合「先定题、细节由用户补」。
- 刻意**不提供「直接发送」**：越过发送前这道关不属于本区职责。

### 宽度与位置

- `width: "input"`（默认）与输入框同宽，适合补充说明一类的窄内容。
- `width: "wide"` 铺满页面可用宽度（窄窗口铺满、宽屏取八成），留给画廊、素材墙这类「内容本身就是主角」的东西。
- 该区在输入栏**下方**独立成块，跟着内容长高；命令面板展开时整块让位——那是打断式交互。
- 没有贡献上屏时连槽位都不给，页面不会留一块空白。

### 团队会话

团队会话与单专家会话一样会把**工作区**与**轮次开始**报给插件，因此本区里挂的东西（附件、插入的文本）在团队会话里同样有去处。

## 外部应用 ctx.shell

把本机路径交给本机的编辑器、文件管理器或终端。权限 `shell.open-external-app`，要求 Plugin API `^2.10.0`。

```ts
interface PluginShellApi {
  /** 列出能打开该路径的应用；传 null 只列本机装了哪些。 */
  listExternalApplications(targetPath: string | null): Promise<PluginExternalApplication[]>;
  openPathWithApplication(targetPath: string | null, appId: string, kind: PluginExternalApplicationKind): Promise<void>;
  openPathWithDefaultApplication(targetPath: string): Promise<void>;
}

interface PluginExternalApplication {
  id: string;             // 平台内稳定标识，原样回传给 openPathWithApplication
  name: string;           // 菜单里显示的名字
  kind: "editor" | "file-manager" | "terminal" | "other";
  iconUrl?: string;       // 应用自己的图标（PNG data URL），拿不到时省略
  isDefault: boolean;     // 系统对目录的默认处理程序
}
```

平台差异全部由宿主处理，插件不要自己拼命令：

| 平台 | 探测 | 启动 |
| --- | --- | --- |
| macOS | 标准应用目录 + LaunchServices | `open`（文件管理器直接打开目录本身） |
| Windows | 注册表 App Paths / `HKCR\Applications` / 安装目录扫描 | 直接启动 exe；`explorer.exe`、`wt.exe`、控制台程序各有对应处理 |
| Linux | `.desktop`（声明 `inode/directory`） | 执行 `.desktop` 里的 Exec |

`targetPath` 传 `null` 时只启动应用、不打开目录（例如「先开编辑器」）。SSH 远程项目的目录不在本机，插件应自行判断并返回 `null` 的顶栏声明，而不是把 `ssh://…` 交给宿主。

官方示例见 `packages/plugins/presets/open-in-app`。

## 会话页顶栏动作 registerHeaderAction

在会话页顶栏右侧的**宿主统一按钮组**里加一格，例如「用外部应用打开」。

- 权限：`ui.slot.header-action`（缺权限 = warn + noop）
- 需要 Plugin API `^2.9.0`
- 当前只出现在会话页顶栏

### 它是声明式的：你只决定「是什么」，不决定「长什么样」

顶栏右侧是**一个**按钮组，内置按钮（导出 / 置顶 / 终端 / 底部面板）和所有插件动作排在同一组里。外观、间距、弹层皮肤全部由宿主渲染，插件**不能**传 `className` / `style`，也不能替换按钮本身，更不能在顶栏里画自己的控件。你能给的只有：

| 字段 | 说明 |
| --- | --- |
| `title`（必填） | 悬浮提示与无障碍名称。**按钮上没有文字**，用户靠图标 + 这条提示认出它；最长 40 字，超出截断 |
| `icon`（必填） | 图标节点。宿主放进 16px 固定方框、忽略指针事件，建议用 iconify：`<span className="icon-[solar--folder-linear]" />` |
| `badge` | 数字（≥ 1，超过 99 显示 `99+`）或 `true`（红点）；其它值被忽略 |
| `active` / `disabled` | 选中态 / 禁用态 |
| `onClick` / `menuItems` / `popover` | **三选一**的点击行为，见下 |

三种点击行为按 `menuItems` > `popover` > `onClick` 取第一个存在的；一个都没有，这个动作不显示并在控制台打一条 warn。

- `menuItems`：下拉菜单，最多 20 项，`{ id, label, icon?, onSelect, disabled?, destructive?, separatorBefore? }`，`id` 在菜单内唯一，非法项被丢弃；
- `popover`：一个 React 组件（props `{ close }`），**这是唯一允许自定义内容的地方**。气泡的背景、圆角、投影由宿主固定，宽高随内容自适应（最大约 32rem，超出滚动）；
- `onClick`：点击直接执行。

### 注册：`useAction` 是一个 hook

```ts
interface PluginHeaderActionContribution {
  id: string;        // 本插件内唯一，≤ 64 字符；用户布局按 `${pluginId}:${id}` 记忆，别随意改名
  order?: number;    // 只决定「用户没调整过时」的初始位置，小的靠左
  useAction: () => PluginHeaderActionState | null; // 返回 null = 此刻不适用，不显示、不占名额
}
```

宿主在会话页顶栏挂载期间一直调用 `useAction`，所以里面可以用任意 hook（`useActiveConversation()`、`useTranslation()`、你自己的 store），数据变化就自然重新声明：

```tsx
import { useActiveConversation, useTranslation } from "@astravia-org/plugin-sdk";

function useOpenInApp() {
  const { t } = useTranslation();
  const { cwd } = useActiveConversation();
  if (!cwd) return null; // 没有项目目录：不显示
  return {
    title: t("action.title"),
    icon: <span className="icon-[solar--square-arrow-right-up-linear]" />,
    menuItems: [
      { id: "finder", label: "Finder", onSelect: () => openIn("Finder", cwd) },
      { id: "vscode", label: "VS Code", onSelect: () => openIn("Visual Studio Code", cwd) },
    ],
  };
}

// activate 里注册
ctx.ui.registerHeaderAction({ id: "open-in-app", order: 100, useAction: useOpenInApp });
```

带气泡的例子：

```tsx
function useHistory() {
  const unread = useUnreadCount();
  return {
    title: "历史",
    icon: <span className="icon-[solar--history-linear]" />,
    badge: unread,
    popover: ({ close }: { close: () => void }) => <HistoryList onPick={close} />,
  };
}
```

`useAction` 的约束（违反时只会让**你这一项**消失，不会影响别的动作）：

- 渲染期必须是纯计算：不要在里面发请求、起定时器，这类副作用放 `useEffect`；
- 抛错由宿主错误边界吞掉，该项消失并在控制台记录；
- 每次渲染可以返回新对象，宿主不依赖引用相等，也不要求你 `useMemo`；
- `onClick` / `onSelect` 抛错或返回的 Promise 被拒绝，宿主只记日志；
- 声明不合法（缺 `title` / `icon`、没有任何点击行为）：该项不显示，控制台 warn 一次。

### 宿主怎么摆放：你不能假定自己在顶栏上

- 顶栏最多显示 **7 格**（不含最右侧固定的「活动面板」开关），**内置与插件共用**这 7 个名额；
- 超出的、以及用户主动收起的动作进入**收纳**：鼠标悬浮在按钮组上时，组下方出现一条小白条，点开是收纳托盘。托盘里只有图标，点一下直接使用；
- 打开托盘即进入编辑状态：按钮组里没被占用的席位显示为虚线方框；把托盘里的图标拖进按钮组就上栏，把按钮组里的按钮拖进托盘就收纳，组内也能拖动换序。这份布局按 `${pluginId}:${id}` 记在本机；
- **默认布局**：用户从没调整过时，顶栏只显示「终端」、「底部面板」、「导出」，按这个顺序，**其余动作（包括你的插件）默认都在收纳里**，需要用户自己拖到顶栏。所以不要指望用户一装上就在顶栏看到你的按钮；
- 用户调整过之后以他存下来的布局为准。此后新装插件的动作：顶栏还有空位就按 `order` 排进去，没有空位进收纳，**不会挤走用户已有的布局**；
- 被收纳的动作带角标时，宿主会把小白条变红，角标不会被藏起来；
- 被收纳的菜单 / 气泡动作点击后在托盘旁弹出，内容与在顶栏时一致。

所以：不要依赖自己在顶栏上的位置，不要依赖相邻的是谁，也不要在文案里写「左边的按钮」。

**状态读数（tok/s、费用、上下文占用这类）**：`label` 只在顶栏不拥挤时显示，被收纳或挤窄时只剩图标。所以读数要同时写进 `title`（悬浮提示里也看得到），需要细节的放进 `popover`；想默认就被看见再加 `pin: "prefer"`。生成速度的数据源见 [生成指标](./conversation-and-agent.md#生成指标)。

### 工程上的限制一览

| 项 | 限制 |
| --- | --- |
| 贡献 id | 本插件内唯一，≤ 64 字符，重复注册抛错 |
| `title` | 必填，≤ 40 字 |
| `icon` | 必填，16px 固定方框，忽略指针事件 |
| `menuItems` | ≤ 20 项，id 不重复，`label` ≤ 40 字 |
| `badge` | 数字 ≥ 1 或 `true` |
| 点击行为 | `menuItems` / `popover` / `onClick` 三选一 |
| 样式 | 不可自定义（仅 `popover` 组件内部自由） |
| 顶栏名额 | 7 格，内置与插件共用 |
| 出现位置 | 仅会话页 |

## 输入框按钮 registerComposerAction

在输入框**模型选择器左侧**放一个图标按钮，点它直接执行、弹菜单或弹气泡。适合「对我正在写的这段话做点什么」：优化提示词、套模板、翻译草稿。需要 Plugin API `^2.15.0`。

- 权限：`ui.slot.composer-action`（缺权限 **warn + noop**）
- 读草稿要 `conversation.draft.read`，改写草稿要 `conversation.draft.write`；未授予时读到空串、写入被忽略并在控制台警告
- 会话页与新会话页都会出现，`surfaces` 可以收窄

与 [输入栏动作 registerInputAction](#输入栏动作-registerinputaction) 的分工：那是输入框下方的**开关**，开着时给下一次发送加料；这是一次性的**动作**，点了就做完。

声明方式与 [顶栏动作](#会话页顶栏动作-registerheaderaction) 相同：`useAction` 是一个 React hook，返回此刻的声明，`onClick` / `menuItems` / `popover` 三选一，校验与截断规则一样。区别有三点：没有文字（`label` 不生效，名称全靠 `title`），多了 `busy`，多了提示卡入口 `tooltipLinks` 与说明 `tooltipDescription`。

```tsx
ctx.ui.registerComposerAction({
  id: "polish",
  order: 10,
  useAction: ({ hasDraft, draft }) => {
    const [busy, setBusy] = useState(false);
    return {
      title: t("polish.title"),
      icon: <span className="icon-[solar--magic-stick-3-linear]" />,
      disabled: !hasDraft,
      disabledReason: t("polish.empty"),
      busy,
      onClick: async () => {
        setBusy(true);
        try {
          const { text } = await ctx.ai.complete({ prompt: draft.read() });
          draft.replace(text);
        } finally {
          setBusy(false);
        }
      },
    };
  },
});
```

上下文（`PluginComposerActionContext`）：

| 字段 | 说明 |
| --- | --- |
| `surface` | `"conversation"` 或 `"new-session"` |
| `cwd` | 当前工作目录，没有项目时为 `null` |
| `hasDraft` | 输入框有没有内容。只在空与非空之间切换时变化，hook 不会每敲一个字重跑一次 |
| `draft.read()` | 此刻的草稿全文，在点击回调里调用；引用的文件、技能以文本形式出现 |
| `draft.replace(text)` | 整体替换草稿并把焦点还给输入框；用户按撤销能回到替换前 |

`busy: true` 时宿主把图标换成转圈并拦下点击。等模型、等网络这类事情要设它，否则用户会以为没点上而连点。

图标按 14px 显示，与右侧模型选择器的图标同高，比顶栏按钮小一号；`icon` 里不必再写尺寸。

鼠标停在按钮上时宿主弹出写着 `title` 的提示卡（代替原生悬浮提示，鼠标可以移进去）。`tooltipLinks` 里的入口最多 3 个，每项 `{ id, label, icon?, onSelect }`，名称最长 24 字；点了提示卡先收起再调 `onSelect`。入口有两种摆法：给了 `icon` 的排在标题右边、只显示图标，`label` 作悬浮提示与读屏名称；不给 `icon` 的是主题色加粗的文字链接，接在 `tooltipDescription` 末尾（没有说明时在标题下一行），名称要写成能单独读懂的动作，例如「配置优化提示词」而不是「设置」。用来放「设置」这类和按钮有关、又不值得单占一格的去处：

```tsx
tooltipLinks: [
  {
    id: "settings",
    label: t("polish.settings"),
    icon: <span className="icon-[solar--settings-linear]" />,
    onSelect: () => ctx.ui.openWorkspaceView("settings"),
  },
],
```

`tooltipDescription`（Plugin API `^2.16.0`）是提示卡里标题下面的一句说明，最长 80 字，讲清按钮做什么；只有图标的按钮光看标题往往猜不出点了会怎样。旧宿主忽略它，不需要为它提高 `pluginApiVersion` 下限。

按钮禁用时收不到悬停，退回原生提示（先写 `disabledReason`）；按钮收进收纳时不显示提示卡。

### 宿主怎么摆放

- 所有插件的按钮排成一行，按 `order` 从左到右，紧挨模型选择器；`useAction` 返回 `null` 的不占位；
- 输入框变窄时这一行先让位：放不下的按钮**从右往左**收进这一行最右边的「收纳」按钮，点开是一个列表；收纳里的菜单动作展开二级菜单，气泡动作的内容在二级浮层里内联展开（宽度随内容，最宽约 32rem）；
- 被收纳的按钮带角标时，收纳按钮也带一个点。

所以不要假定自己一定露在输入框上，也不要在文案里写「左边的按钮」。需要全屏展示结果（多个候选让用户挑一个）时，在 [全局浮层](#全局浮层-registerglobalslot) 里放 `StageDialogContent`，由按钮的回调打开它，见 [styling-and-pitfalls](./styling-and-pitfalls.md#全屏舞台浮层-stagedialogcontent)。

官方示例：`packages/plugins/presets/prompt-optimize`（优化提示词：直接改写、挑方向、多版本挑选）。

## 工具行内渲染 registerToolCallSlot

按 **toolName** 替换宿主默认的工具调用行内 UI（transcript 内嵌渲染）。**首个注册胜**。

- 权限：`ui.slot.tool-call`（缺权限**抛错**）
- 与消息卡片互补：卡片挂在消息下方；本槽替换**工具调用那一行**的渲染
- 默认独立显示、始终可见；传 `foldable: true`（Plugin API `^2.24.0`）则留在折叠的工作过程里，组件就是其中那一行、没有再展开的一层，适合过程记录，请只画轻量的一行。可折叠的工具不注入 `md_intro`，codemode 脚本仍可调用，手机端按普通工具行显示
- 插件工具也可返回 `cards` 走消息卡片

```ts
ctx.ui.registerToolCallSlot({
  id: "my-tool-ui",
  toolName: "my_tool",
  component: MyToolCallView, // props: { toolCall: { toolCallId, toolName, args, status, result?, isError? } }
});
```

## 本轮 Turn 卡 registerTurnCard

在消息列表底部（**最新一轮**）挂一张**不绑定 tool 调用**的卡片。宿主挂载组件；插件自行决定可见性（不适用时 `return null`）。

- 权限：`ui.slot.turn-card`（缺权限**抛错**）
- **`scope_use` fail-closed**
- 典型：git「本轮变更」卡（只在仓库有变更时显示）

```ts
ctx.ui.registerTurnCard({
  id: "changes",
  component: GitTurnCard,
  scope_use: ["project"],
});
```

示例：`packages/plugins/presets/git`。

## 键盘快捷键 registerShortcutScope

把绑定挂到宿主统一的 **ShortcutScopeStack**（与宿主 UI 同一条链路：`modal` > `overlay` > `surface` > `app`）。**不要**在插件里 `document.addEventListener("keydown")`。

- 权限：`ui.shortcuts.register`（缺权限**抛错**）
- 可用 kind：`surface` | `overlay` | `modal`（**不能**用 `app`——留给宿主可配置的全局动作）
- 键格式与宿主 `eventToShortcut` 一致，如 `"mod+s"`、`"escape"`、`"arrowleft"`、`"="`、`"-"`
- `when`：`always`（默认）| `editable` | `not-editable`
- 组件内优先用 `usePluginShortcutScope`（在 `activate` 里把 `ctx.ui.registerShortcutScope` 存到模块变量，再传给 hook）

```ts
// activate
let registerShortcutScope = ctx.ui.registerShortcutScope.bind(ctx.ui);
// 或：setRegisterShortcutScope((c) => ctx.ui.registerShortcutScope(c));

// React 组件
import { usePluginShortcutScope, type PluginShortcutBinding } from "@astravia-org/plugin-sdk";

const bindings: PluginShortcutBinding[] = [
  { key: "=", when: "not-editable", run: () => zoomIn() },
  { key: "-", when: "not-editable", run: () => zoomOut() },
  { key: "0", when: "not-editable", run: () => resetZoom() },
];

usePluginShortcutScope(registerShortcutScope, {
  id: "zoom",
  kind: "surface",
  bindings,
});

// 全屏时用更高 kind，避免被宿主 surface（如文件预览 Esc）抢走
usePluginShortcutScope(registerShortcutScope, {
  id: "fullscreen-esc",
  kind: "overlay",
  active: isFullscreen,
  bindings: [{ key: "escape", run: () => exitFullscreen() }],
});
```

命令式（`activate` 或副作用里）：

```ts
const handle = ctx.ui.registerShortcutScope({
  id: "panel-keys",
  kind: "surface",
  exclusive: false,
  enabled: () => panelOpen,
  bindings: () => [
    { key: "escape", run: () => closePanel() },
  ],
});
// 卸载时宿主会统一 dispose；也可手动 handle.dispose()
```

示例：`packages/plugins/presets/media-viewer`（缩放 / 全屏 Esc）。
