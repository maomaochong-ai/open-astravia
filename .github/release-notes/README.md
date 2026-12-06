# 发布说明（Release Notes）

每个桌面端版本一个文件，命名为 `v<major>.<minor>.<patch>.md`，例如 `v0.5.58.md`。
`desktop-release` 工作流发布 GitHub Release 时，直接把对应文件作为 Release 正文，
所以这里写的就是用户在 Release 页面读到的内容。

## 什么时候写

新增功能、修复缺陷、合并 PR、关闭 issue 之后，把对应条目补进**当前开发中版本**的文件里
（版本号以 `apps/desktop/package.json` 的 `version` 为准）。文件不存在就新建。
发布流水线会校验该文件存在，缺失即发版失败。

## 怎么写

- 标题用 `# Astravia <版本号>`，不写日期。
- 正文分两段：`## English` 在前，`## 中文` 在后。两段的条目数量与顺序一一对应，
  分 `### New` / `### Improvements` / `### Fixes` / `### Other` 与
  `### 新增` / `### 改进` / `### 修复` / `### 其他`，没有内容的小节直接省略。
- 每节最多 6 条，单条中文不超过 90 字、英文不超过 240 字符，用 `- ` 开头，
  加粗前缀一句话概括，后面补一句用户能感知的后果。
- 面向用户描述影响：说清楚用户会看到什么变化，而不是改了哪个函数。行为有取舍时把代价一并写出来。
- 不写文件路径、代码标识符和实现细节。关联 PR 或 issue 时在条目里用 `owner/repo#123`
  格式，例如 `maomaochong-ai/open-astravia#8`。
- 文末写 `**Full Changelog**: https://github.com/maomaochong-ai/open-astravia/compare/<上一版 tag>...<本版 tag>`。
- 已发布版本的文件不再修改；发现写错另起一条修订说明。

发布页两段都显示，应用内的「本版本功能」只显示界面语言对应的那一段：
`apps/desktop/src/shared/release-note-language.ts` 按 `## English` / `## 中文` 取段，
取不到时回落到另一段；没有语言分段的旧文件原样显示。

历史版本（0.5.48 及更早）的记录留在 `apps/desktop/CHANGELOG.md`。
