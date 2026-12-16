import assert from "node:assert/strict";
import test from "node:test";
import { resolveBuildResourceFilters } from "./build-resource-filters.mjs";

// icons/** 必须在三个平台都存在：Windows 用组内的 .ico 改写快捷方式，
// macOS / Linux 也读同一份 resources/build，缺了会在换图标时抛 ENOENT。
//
// login-ui/*.mp4 / *.jpg：登录卡右侧面板的视频与封面。注意只取一级匹配，
// login-ui/source/ 里的母版不进安装包。
test("Windows packages include both the app icon and native drag icon", () => {
	assert.deepEqual(resolveBuildResourceFilters(new Set(["win32"])), [
		"pet/**/*",
		"icons/**/*",
		"login-ui/*.mp4",
		"login-ui/*.jpg",
		"icon.ico",
		"icon.png",
		"askpass/*.exe",
	]);
});

test("platform-specific icon filters remain isolated", () => {
	assert.deepEqual(resolveBuildResourceFilters(new Set(["linux"])), [
		"pet/**/*",
		"icons/**/*",
		"login-ui/*.mp4",
		"login-ui/*.jpg",
		"icon.png",
	]);
	assert.deepEqual(resolveBuildResourceFilters(new Set(["darwin"])), [
		"pet/**/*",
		"icons/**/*",
		"login-ui/*.mp4",
		"login-ui/*.jpg",
		"icon.icns",
		"icon.png",
		"icon-dock.png",
	]);
});

// 母版目录不能被一级通配匹配到——11.9MB 的原始文件不该进安装包。
test("login-ui master copy under source/ is not packaged", () => {
	const filters = resolveBuildResourceFilters(new Set(["win32"]));
	const matches = (path, pattern) => {
		const escaped = pattern
			.replace(/[.+^${}()|[\]\\]/g, "\\$&")
			.replace(/\*\*/g, "\u0000")
			.replace(/\*/g, "[^/]*")
			.replace(/\u0000/g, ".*");
		return new RegExp(`^${escaped}$`).test(path);
	};
	assert.equal(matches("login-ui/hero-neural.mp4", "login-ui/*.mp4"), true);
	assert.equal(matches("login-ui/source/hero-neural-1280.mp4", "login-ui/*.mp4"), false);
	assert.ok(filters.every((filter) => !filter.startsWith("login-ui/source")));
});
