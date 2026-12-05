/**
 * 内置浏览器是独立文档，宿主的 `color-scheme` 不会随 iframe/webview 边界传进去，
 * Chromium 于是按浅色绘制 UA 拥有的部件（滚动条、表单控件、默认画布），深色主题下
 * 就会出现白底滚动条。这里把宿主解析后的主题作为 `color-scheme` 注入 guest。
 *
 * 只声明 color-scheme、不改站点自身的布局色：`:root` 的特异性高于站点常见的
 * `html { color-scheme: … }`，而作者样式里的具体颜色规则仍然照常生效。
 *
 * 深色下额外把表单控件拉回浅色：站点绝大多数只为浅色设计——输入框只写文字色、
 * 背景交给 UA，深色 scheme 会把 UA 背景画成深灰，黑字落在深底上就是一团黑
 * （百度这类搜索框尤其明显）。滚动条仍跟随宿主，站点自己声明了深色 scheme 时
 * 这条兜底会让它的表单回到浅色，这是「看得清」优先于「跟随站点深色」的取舍。
 */
export function browserThemeCss(theme: "light" | "dark"): string {
	if (theme === "light") return ":root { color-scheme: light; }";
	return [":root { color-scheme: dark; }", "input, textarea, select { color-scheme: light; }"].join("\n");
}
