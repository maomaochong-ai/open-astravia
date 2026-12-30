import type { DesignSystem } from "./types";

/**
 * 按用户说的名字找设计资源里的一套风格（纯函数）。
 *
 * 只认名字，不认形容词：「极简」「高级感」不该把人带进某一套现成风格里。所以这里从不
 * 返回完整名单，也不拿 blurb / tags 去做语义匹配——给模型一张菜单，它就会从里面挑一个。
 */

/** 常见的中文叫法与简称。清单条目自带的 `aliases` 会与这里合并，新风格不必等插件发版。 */
const BUILT_IN_ALIASES: Readonly<Record<string, readonly string[]>> = {
	airbnb: ["爱彼迎"],
	anthropic: ["Claude"],
	apple: ["苹果"],
	claymorphism: ["Clay", "黏土", "粘土", "黏土拟态", "粘土拟态"],
	"doodle-pop": ["Doodle", "涂鸦", "涂鸦波普"],
	duolingo: ["多邻国"],
	"geometric-bold": ["几何粗体"],
	glassmorphism: ["玻璃拟态", "毛玻璃"],
	"meadow-buddies": ["森林伙伴", "草地伙伴"],
	netflix: ["奈飞", "网飞"],
	openai: ["ChatGPT"],
	"retro-95": ["Windows 95", "Win95", "复古95"],
};

/** 用户会顺口带上的后缀，不是名字的一部分。 */
const SUFFIX = /(?:设计风格|设计体系|设计系统|设计|风格|风|designsystem|design|style)$/;

/** 大小写、空格、连字符、全半角都不算差别。 */
function normalize(value: string): string {
	return value
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[^\p{L}\p{N}]/gu, "");
}

function editDistance(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, index) => index);
	for (let i = 1; i <= a.length; i++) {
		const next = [i];
		for (let j = 1; j <= b.length; j++) {
			next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
		}
		row = next;
	}
	return row[b.length];
}

function namesOf(system: DesignSystem): string[] {
	return [system.id, system.name, ...(BUILT_IN_ALIASES[system.id] ?? []), ...(system.aliases ?? [])]
		.map(normalize)
		.filter((name) => name.length > 0);
}

export interface StyleMatch {
	system: DesignSystem | null;
	/** 没有正好对上时，名字非常接近的（拼错、多带了字），最多两个。 */
	near: DesignSystem[];
}

const MAX_NEAR = 2;

export function matchDesignSystem(query: string, systems: readonly DesignSystem[]): StyleMatch {
	const full = normalize(query);
	if (!full) return { system: null, near: [] };
	const stripped = full.replace(SUFFIX, "");
	const wanted = stripped ? [full, stripped] : [full];

	const exact = systems.find((system) => namesOf(system).some((name) => wanted.includes(name)));
	if (exact) return { system: exact, near: [] };

	const isNear = (name: string): boolean => {
		if (name.length < 5) return false;
		if (full.includes(name)) return true;
		return editDistance(stripped || full, name) <= (name.length >= 8 ? 2 : 1);
	};
	return { system: null, near: systems.filter((system) => namesOf(system).some(isNear)).slice(0, MAX_NEAR) };
}
