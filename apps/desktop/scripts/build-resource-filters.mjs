export function resolveBuildResourceFilters(families) {
	// 应用图标：设置里选中的图标要在运行时从 resources/build 读取。
	// 按设置页的三个分组分目录，png 源图与 Windows 的 .ico 都在组里。
	//
	// login-ui：登录卡右侧面板的背景视频与封面。打包后渲染层不再有 Vite 的
	// 开发服务器，产物里那份已经带 hash 的文件才是真正被引用的；这两条是
	// 给主进程侧需要用到的“与产物同源的一份”预留的。
	// source/ 存原始母版（11.9MB），不随安装包分发。
	const filters = new Set(["pet/**/*", "icons/**/*", "login-ui/*.mp4", "login-ui/*.jpg"]);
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
		// Windows 的 SSH_ASKPASS 必须是真 .exe，见 src/main/ssh/askpass-forwarder。
		filters.add("askpass/*.exe");
	}
	return [...filters];
}
