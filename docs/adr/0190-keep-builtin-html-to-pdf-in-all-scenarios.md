# ADR-0190：内置 HTML→PDF 保留在所有场景

## 状态

已接受（决策于 2026-11-25）。

## 背景

`html_to_pdf` 是本项目的一项平台能力，实现链完整：

| 环节 | 位置 |
| --- | --- |
| 工具实现 | `packages/runtime-node/src/coding/tools/html-to-pdf/html-to-pdf-tool.ts` |
| 渲染后端 | `apps/desktop/src/main/pdf/html-to-pdf.ts`（桌面端 PDF 命令行模式） |
| 场景声明 | `packages/coding-agent/src/tool-policy/platform-tool-declarations.ts`：`html_to_pdf: ALL_SCENARIO_DOCUMENT` |
| 工具顺序 / 描述 | `model-tool-order.ts`、`system-prompt-policy.ts` |
| 内置工具名清单 | `composition/coding-agent-built-in-tool-names.ts` |
| 会话视图解析 | `apps/desktop/.../tool-views/shared/parse-tool.ts` |
| CLI 帮助 | `apps/cli-host/src/agent-help.ts` |

参照实现在同阶段把「每个会话都挂这个工具」改成「会话不带内置 HTML→PDF」，目的是缩短工具
列表。那是一次**能力削减**：用户不再能在任意会话里把 HTML 转成 PDF，只能自己装工具或写脚本。

## 决策

**保留 `html_to_pdf`，且保持「所有场景可用」。**

- 不动场景声明（继续 `ALL_SCENARIO_DOCUMENT`），不把它降级为可选工具或技能。
- 不给它加「仅文档场景」以外的新门禁：它已经是最宽的声明，再宽没有意义。
- 工具列表长度的压力用别处解决：工具顺序表已把 PDF 相关工具排在靠后位置，模型按需取用；
  真正的上下文成本来自描述文字长度，而不是工具数量。

## 代价

- 每个会话模型的工具清单里多一个条目。这是有意的：本项目的定位是「文档与知识工作」，
  HTML→PDF 是常用动作，不是长尾能力。

## 备选方案

- **改成技能按需加载**：需要用户先知道技能名字，且技能调用多一轮交互；对高频动作是净损失。
- **移除**：直接失去能力，与用户诉求冲突。

## 与该能力的相邻约定

`doc_to_pdf`（Office → PDF）、`extract_text_from_pdf`、`render_pdf_page`、
`extract_text_from_img` 与它同属文档族，同样保持可用；四者共享 `ALL_SCENARIO_DOCUMENT`
的声明口径，改动其中一个口径时应同步检查其余。
