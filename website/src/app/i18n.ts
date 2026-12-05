import { type Lang, useLang } from "./lang";
import { EN } from "./i18n/en";

/**
 * 文案翻译：字典以中文原文为 key。
 *
 * 为什么按原文取而不是给每条文案起 id：站点是静态文案，没有复用与版本化需求；
 * 用原文当 key 意味着中文页面不需要改动（`tr()` 找不到英文时原样返回），
 * 也不用维护一份 id ↔ 中文的对照表。代价是中文改字要同步改字典 key，
 * 所以 `test/i18n.test.ts` 会检查「页面里出现的中文是否都在字典里」。
 */
export function translate(lang: Lang, zh: string): string {
	if (lang === "zh") return zh;
	return EN[zh] ?? zh;
}

/** 组件里用：`const t = useTr(); … {t("下载客户端")}` */
export function useTr(): (zh: string) => string {
	const { lang } = useLang();
	return (zh: string) => translate(lang, zh);
}

/** 需要按语言整段替换（而不是逐条翻译）时用。 */
export function useLangValue(): { lang: Lang; zh: boolean } {
	const { lang } = useLang();
	return { lang, zh: lang === "zh" };
}
