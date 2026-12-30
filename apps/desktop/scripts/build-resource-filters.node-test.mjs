import assert from "node:assert/strict";
import test from "node:test";
import { resolveBuildResourceFilters } from "./build-resource-filters.mjs";

// 图标必须覆盖三个平台运行时实际查找的文件：Windows 用 -round.png 与 .ico，
// macOS 用 -mac.png，Linux 用 -round.png。别的平台取景、满幅源图和草稿都不该进包。
//
// login-ui 的视频与封面由 LoginHeroMedia 经 Vite import 进渲染层产物，
// extraResources 不再重复携带。

function matchesFilter(filters, path) {
	const escaped = (pattern) =>
		pattern
			.replace(/[.+^${}()|[\]\\]/g, "\\$&")
			.replace(/\*\*/g, "\u0000")
			.replace(/\*/g, "[^/]*")
			.replace(/\u0000/g, ".*");
	const toRegExp = (pattern) => new RegExp(`^${escaped(pattern)}$`);
	const includes = filters.filter((filter) => !filter.startsWith("!"));
	const excludes = filters.filter((filter) => filter.startsWith("!")).map((filter) => toRegExp(filter.slice(1)));
	if (excludes.some((pattern) => pattern.test(path))) return false;
	return includes.some((pattern) => toRegExp(pattern).test(path));
}

test("Windows packages include both the app icon and native drag icon", () => {
	assert.deepEqual(resolveBuildResourceFilters(new Set(["win32"])), [
		"pet/**/*",
		"icons/**/*-round.png",
		"icons/**/*.ico",
		"icon.ico",
		"icon.png",
		"askpass/*.exe",
	]);
});

test("platform-specific icon filters remain isolated", () => {
	assert.deepEqual(resolveBuildResourceFilters(new Set(["linux"])), [
		"pet/**/*",
		"icons/**/*-round.png",
		"icon.png",
	]);
	assert.deepEqual(resolveBuildResourceFilters(new Set(["darwin"])), [
		"pet/**/*",
		"icons/**/*-mac.png",
		"icon.icns",
		"icon.png",
		"icon-dock.png",
	]);
});

test("only the current platform's runtime icon variants are packaged", () => {
	const win = resolveBuildResourceFilters(new Set(["win32"]));
	assert.equal(matchesFilter(win, "icons/classic/monogram-m-round.png"), true);
	assert.equal(matchesFilter(win, "icons/classic/monogram-m.ico"), true);
	assert.equal(matchesFilter(win, "icons/classic/monogram-m-mac.png"), false);
	assert.equal(matchesFilter(win, "icons/classic/monogram-m.png"), false);
	assert.equal(matchesFilter(win, "icons/icon-drafts/coding-win.png"), false);
	assert.equal(matchesFilter(win, "login-ui/hero-neural.mp4"), false);
	assert.equal(matchesFilter(win, "login-ui/hero-neural-poster.jpg"), false);

	const mac = resolveBuildResourceFilters(new Set(["darwin"]));
	assert.equal(matchesFilter(mac, "icons/classic/monogram-m-mac.png"), true);
	assert.equal(matchesFilter(mac, "icons/classic/monogram-m-round.png"), false);
	assert.equal(matchesFilter(mac, "icons/classic/monogram-m.ico"), false);
	assert.equal(matchesFilter(mac, "icons/icon-drafts/coding-win.png"), false);

	const linux = resolveBuildResourceFilters(new Set(["linux"]));
	assert.equal(matchesFilter(linux, "icons/classic/monogram-m-round.png"), true);
	assert.equal(matchesFilter(linux, "icons/classic/monogram-m-mac.png"), false);
	assert.equal(matchesFilter(linux, "icons/classic/monogram-m.ico"), false);
	assert.equal(matchesFilter(linux, "icons/icon-drafts/coding-win.png"), false);

	// 跨平台目标按 Set 合并，不重复添加同一模式。
	assert.deepEqual(resolveBuildResourceFilters(new Set(["win32", "linux"])), [
		"pet/**/*",
		"icons/**/*-round.png",
		"icon.png",
		"icons/**/*.ico",
		"icon.ico",
		"askpass/*.exe",
	]);
});
