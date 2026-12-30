export function resolveBuildResourceFilters(families) {
	// 应用图标：设置里选中的图标要在运行时从 resources/build 读取。
	// 运行时每个平台只读一种取景（见 src/main/app-icon/app-icon-service.ts）：
	// - Windows：<id>-round.png（窗口/任务栏）与 <id>.ico（托盘、快捷方式）；
	// - macOS：<id>-mac.png；
	// - Linux：<id>-round.png。
	// 其余平台的取景、满幅 <id>.png 源图和 icon-drafts/ 草稿都不进安装包。
	//
	// login-ui 不复制：LoginHeroMedia 通过 Vite import 视频与封面，渲染层产物里
	// 已经有带 hash 的副本，放这里只会多带一份重复素材。
	const filters = new Set(["pet/**/*"]);
	if (families.has("darwin")) {
		filters.add("icons/**/*-mac.png");
		filters.add("icon.icns");
		filters.add("icon.png");
		filters.add("icon-dock.png");
	}
	if (families.has("linux")) {
		filters.add("icons/**/*-round.png");
		filters.add("icon.png");
	}
	if (families.has("win32")) {
		filters.add("icons/**/*-round.png");
		filters.add("icons/**/*.ico");
		filters.add("icon.ico");
		// file-transfer.ts 使用 PNG 作为可缩放的原生拖拽图标。
		filters.add("icon.png");
		// Windows 的 SSH_ASKPASS 必须是真 .exe，见 src/main/ssh/askpass-forwarder。
		filters.add("askpass/*.exe");
	}
	return [...filters];
}
