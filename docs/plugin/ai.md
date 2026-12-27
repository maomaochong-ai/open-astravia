# AI 文本能力

`ctx.ai` 让插件调用用户已经在 Astravia 中配置的文本模型。模型发现、默认模型解析、API Key 与登录凭据注入、实际请求都由 Desktop 主进程负责；插件只能看到脱敏后的模型描述与完成结果。

## 权限

- `ai.models.list`：调用 `ctx.ai.listModels()`。
- `ai.complete`：调用 `ctx.ai.complete()`、`ctx.ai.stream()` 或 `ctx.ai.chat()`，可能产生模型费用或消耗用户额度。

两项权限独立。只知道固定模型标识的插件可以仅声明 `ai.complete`；需要**自己拿清单**（自定义排序、过滤或展示清单本身）时才同时声明 `ai.models.list`，只是让用户挑一个模型用下面的 `ModelPicker` 就够了，不需要这条权限。

## 列出模型

```ts
const { defaultModel, models } = await ctx.ai.listModels();

const options = models.map((model) => ({
  value: model.modelKey,
  label: model.name,
  provider: model.provider,
}));
```

列表只包含当前可用且支持文本输入的模型。`modelKey` 使用 `provider/model` 格式；`defaultModel` 只有在用户设置的默认模型当前可用时才返回，否则为 `null`。

## 让用户选模型：`ModelPicker`

```tsx
import { ModelPicker } from "@astravia-org/plugin-sdk";

<ModelPicker
  value={selectedModelKey}
  onChange={setSelectedModelKey}
  emptyOption={{ label: t("followDefault") }}
  ariaLabel={t("model")}
/>
```

它就是会话输入栏右下角那一个选择器：同一份模型清单（含登录后的云端目录）、服务商分栏、收藏、搜索、模型详情、推理档位与主题定制全部由宿主提供，插件只决定选中的 `modelKey` 写到哪。

| 字段 | 说明 |
| --- | --- |
| `value` | 当前选中的 `provider/modelId`；`null` 表示未选 |
| `onChange` | 选中回调；只有提供了 `emptyOption` 时才会收到 `null` |
| `reasoning` | `{ value, onChange }`，提供后出现「推理档位」一栏 |
| `emptyOption` | 列表顶部的空值项（如「跟随默认」），选中它回调 `null` |
| `placeholder` | 未选中时触发器上的文案 |
| `defaultModelKey` | 打「默认」徽章的模型；缺省为用户设置的默认模型 |
| `autoSelectDefault` | 未选中时自动选上宿主默认模型（只回调一次） |
| `variant` | `field`（默认，表单选择框）或 `inline`（输入栏胶囊） |
| `className` / `menuClassName` | 追加到触发器 / 弹出菜单的类名；菜单挂在 body 上默认 `z-50`，放在更高浮层里时用它抬高 |

`ModelPicker` 不需要任何权限，也不需要 `hostThemeUi`。选出来的 `modelKey` 可直接交给
`ctx.ai.complete({ modelKey })`、`ctx.official.sessions.create({ modelKey })`；能否真正调用仍由对应能力决定。

## 完成文本

```ts
const result = await ctx.ai.complete({
  modelKey: selectedModelKey,
  systemPrompt: "在不改变含义的前提下优化用户提示词。只返回优化结果。",
  prompt: userPrompt,
  temperature: 0.3,
  maxTokens: 1200,
});

console.log(result.text, result.usage.totalTokens);
```

`modelKey` 可省略，此时宿主使用用户明确设置且当前可用的默认模型；没有可用默认模型时调用会失败。`reasoning` 只会传给声明支持推理的模型，`maxTokens` 不会超过该模型自身的输出上限。

`complete` 是单轮契约（`systemPrompt + prompt`），不接受工具或图片。多轮对话使用下方的 `chat`；插件提供 API Key 仍然不被接受——凭据永远由宿主注入。

## 模型配置错误：`PluginAiError`

请求还没发给服务商、就因为用户的模型配置无法进行时，`complete` / `stream` / `chat` 抛出 `PluginAiError`（`pluginApiVersion` 写 `^2.21.0`）：

| `code` | 含义 |
| --- | --- |
| `model-not-configured` | 宿主里一个可用的模型都没有 |
| `model-unavailable` | 模型已被删除、停用，或不接受文本输入 |
| `credentials-missing` | 模型存在，但服务商没有可用的凭据 |

另有 `modelSource`（`"request"` 是插件传了 `modelKey`，`"default"` 是宿主选的）、`modelKey` 与 `provider`。`message` 已按界面语言写好，可以直接显示。

通常不需要自己判断，把错误原样交给 `notify` 即可，宿主会补上原因和跳转按钮：

```ts
try {
  await ctx.ai.complete({ modelKey: settings.modelKey ?? undefined, prompt });
} catch (error) {
  ctx.ui.notify({
    message: "生成失败，内容没有改动。",
    error,
    // 插件让用户单独选模型时提供：所选模型失效后，「更换模型」会打开这里
    modelSettingsAction: () => ctx.ui.openWorkspaceView("settings"),
  });
}
```

- 重新包装错误时用 `new Error(message, { cause: error })` 保留原因，否则宿主认不出来。
- 不调用 `notify` 就不会有任何引导：宿主分不清请求来自用户点击还是后台任务，不会自行弹提示。
- 限流、断网、余额不足、API Key 填错等服务商返回的失败不属于这一类，仍是普通错误。

## 流式完成

`ctx.ai.stream()` 与 `complete()` 接受相同请求并返回相同的最终结果，但会在生成期间通过
`onTextDelta` 交付增量文本。`delta` 是本次新增片段，`text` 是截至当前事件的完整文本；UI 通常直接使用
`text` 更新同一条消息，完成后再使用 Promise 返回值保存最终结果。

```ts
const controller = new AbortController();

const result = await ctx.ai.stream(
  {
    modelKey: selectedModelKey,
    systemPrompt: "使用 Markdown 回答；公式使用 LaTeX。",
    prompt: userPrompt,
    maxTokens: 1600,
  },
  {
    signal: controller.signal,
    onTextDelta: ({ text }) => updatePreview(text),
  },
);

await saveAnswer(result.text);
```

传入的 `AbortSignal` 取消时，宿主会中止主进程中的 Provider 请求，而不只是停止 UI 更新。事件与最终结果
仍经过 Capability Schema 校验；模型选择、凭据、额度、错误与 usage 语义均和 `complete()` 相同。

## 多轮对话 chat

`ctx.ai.chat()` 是**无状态**的多轮文本完成：宿主不保存任何会话状态，插件自己持有完整消息转写（需要跨重启保留时配合 `ctx.storage` 持久化），每次调用都发送全量 `messages`。权限沿用 `ai.complete`。当前 `chat()` 只返回完整结果；需要边生成边展示的单轮文本使用 `stream()`。

```ts
const messages: PluginAiChatMessage[] = [
  { role: "user", content: "轮到你走棋了。当前局面：…" },
];

const result = await ctx.ai.chat({
  modelKey: selectedModelKey, // 可省略，同 complete 的默认模型解析
  systemPrompt: "你是中国象棋棋手。",
  messages,
  tools: [
    {
      name: "make_move",
      description: "落子。走法使用 ICCS 坐标，如 h2e2。",
      parameters: {
        type: "object",
        properties: { move: { type: "string" } },
        required: ["move"],
      },
    },
  ],
});
```

- `messages` 为全量转写，元素是 `user` / `assistant` / `toolResult` 三种角色；`assistant` 消息可携带其历史 `toolCalls`，`toolResult` 通过 `toolCallId` 与之对应。
- `tools` 是**插件内部工具**：只对本次请求可见，模型触发时宿主不执行任何东西，只把 `toolCalls` 原样返回（`stopReason: "toolUse"`）。插件自行执行，把结果作为 `toolResult` 消息追加进 `messages` 后再次调用 `chat`，形成插件内部 loop。这类工具**不会**注册进宿主 Agent，不影响正常会话。
- `temperature` / `maxTokens` / `reasoning` 语义与 `complete` 一致。

典型 loop：

```ts
for (;;) {
  const turn = await ctx.ai.chat({ systemPrompt, messages, tools });
  messages.push({ role: "assistant", content: turn.text, toolCalls: turn.toolCalls });
  if (turn.stopReason !== "toolUse") break;
  for (const call of turn.toolCalls) {
    const outcome = runLocalTool(call); // 插件内部执行，例如校验并落子
    messages.push({
      role: "toolResult",
      toolCallId: call.id,
      toolName: call.name,
      content: outcome.text,
      isError: outcome.isError,
    });
  }
}
```
