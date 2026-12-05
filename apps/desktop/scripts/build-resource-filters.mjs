export function resolveBuildResourceFilters(families) {
	// 应用图标：设置里选中的图标要在运行时从 resources/build 读取。
	// 按设置页的三个分组分目录，png 源图与 Windows 的 .ico 都在组里。
	const filters = new Set(["pet/**/*", "icons/**/*"]);
	if (families.has("darwin")) {
		filters.add("icon.icns");
		filters.add("icon.png");
		filters.add("icon-dock.png");
	}
	if (families.has("linux")) {
		filters.add("icon.png");
	}
	if (families.has("win32")) {
		filters.add("icon.ico");
		// file-transfer.ts 使用 PNG 作为可缩放的原生拖拽图标。
		filters.add("icon.png");
	}
	return [...filters];
}
