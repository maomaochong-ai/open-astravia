import type { Disposable } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";

function stylesheetIdentity(href: string): string {
	try {
		const url = new URL(href);
		url.search = "";
		url.hash = "";
		return url.href;
	} catch {
		return href.split(/[?#]/u, 1)[0] ?? href;
	}
}

/** 一份样式文件的使用情况。`users` 按激活先后排列，值是该次激活声明的 URL（含版本参数）。 */
interface SharedStylesheet {
	users: Map<symbol, string>;
	detached?: { links: HTMLLinkElement[]; href: string };
}

const sharedStylesheets = new Map<string, SharedStylesheet>();

function findFederationLinks(identity: string): HTMLLinkElement[] {
	return [...document.head.querySelectorAll<HTMLLinkElement>('link[rel~="stylesheet"]')].filter(
		(link) => stylesheetIdentity(link.href) === identity,
	);
}

function acquireFederationLinks(activation: symbol, href: string): void {
	const identity = stylesheetIdentity(href);
	const shared = sharedStylesheets.get(identity) ?? { users: new Map<symbol, string>() };
	sharedStylesheets.set(identity, shared);
	shared.users.set(activation, href);
	const detached = shared.detached;
	if (!detached) return;
	shared.detached = undefined;
	if (findFederationLinks(identity).length > 0) return;
	for (const link of detached.links) {
		if (detached.href !== href) link.href = href;
		document.head.append(link);
	}
}

function releaseFederationLinks(activation: symbol, href: string): void {
	const identity = stylesheetIdentity(href);
	const shared = sharedStylesheets.get(identity);
	if (!shared?.users.delete(activation)) return;
	const links = findFederationLinks(identity);
	const remainingHref = [...shared.users.values()].at(-1);
	if (remainingHref === undefined) {
		for (const link of links) link.remove();
		if (links.length > 0) shared.detached = { links, href };
		else sharedStylesheets.delete(identity);
		return;
	}
	// 同一路径换了内容（版本参数变了）：换地址重新取，不留旧样式。
	if (remainingHref !== href) for (const link of links) link.href = remainingHref;
}

/**
 * 插件样式有两份：这里导入的一份在最低层；Module Federation 插入的 `<link>` 不带层，
 * 插件的工具类靠它才压得过宿主的重置。联邦对同一个 remote 只插一次 link，而重载时是
 * 新实例先激活、旧实例后停用，所以 link 要等没有实例在用了才能摘，再次启用时还得接回去。
 */
export function loadPluginStyles(plugin: InstalledPlugin): Disposable {
	const pluginLayer = `astravia-plugins.${CSS.escape(plugin.id)}`;
	const activation = Symbol(plugin.id);
	const styles = plugin.styleUrls.map((href) => {
		acquireFederationLinks(activation, href);
		const style = document.createElement("style");
		style.dataset.astraviaPluginId = plugin.id;
		style.textContent = `@import ${JSON.stringify(href)} layer(${pluginLayer});`;
		document.head.append(style);
		return style;
	});
	return {
		dispose: () => {
			for (const style of styles) style.remove();
			for (const href of plugin.styleUrls) releaseFederationLinks(activation, href);
		},
	};
}
