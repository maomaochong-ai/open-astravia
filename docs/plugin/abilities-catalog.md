# 查询能力目录

`ctx.abilities.list()` 只读地查询「能力」页里的技能、MCP、插件与套装，包括市场里没安装的、Astravia 内置的和用户本机的。需要权限 `abilities.read` 与 Plugin API `^2.23.0`。

```ts
const { items, total } = await ctx.abilities.list({ query: "seo", types: ["skill", "plugin"], limit: 50 });
for (const item of items) {
  // { id, type, slug, name, description, tags, category, author, version,
  //   source: { kind: "market" | "builtin" | "local", name?, repository? },
  //   installed, enabled, downloads, matchedFields }
}
```

- `query` 与能力页的搜索框**完全同一套规则**，返回顺序也与页面一致，所以可以用来检查「用户搜这个词能不能找到我」。
- 规则是**不区分大小写的文字包含**，不分词、没有同义词和相关度。市场条目只匹配 `slug`、名称、介绍与标签；`keywords`、`aliases` 不参与搜索，想被某个词搜到，就把它写进介绍或标签。
- 用户自己导入的技能只匹配标识与别名。
- `matchedFields` 说明命中了哪些字段。名称、介绍、标签都按当前界面语言取，换语言结果可能不同。
- 顺序先按下载量，再按名称。GitHub 市场的条目不按下载量排，所以排名主要取决于名称，不代表质量。
- 只支持查询，不能安装。要引导用户安装，请说明去能力页搜索什么。
