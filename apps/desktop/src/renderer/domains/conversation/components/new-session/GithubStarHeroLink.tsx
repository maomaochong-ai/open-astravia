import { openAstraviaGithub } from "@shared/github";
import { newSessionGithubStarVisibleAtom } from "@shared/store/ui-atoms";
import { GithubStarLink } from "@astravia-org/theme-ui/shared";
import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";

/**
 * 新会话页问候语副标题末尾的「给 Astravia 点 Star」。外观设置里关掉后不渲染。
 * 与更新弹窗、版本介绍弹窗里的入口是同一个组件。
 */
export function GithubStarHeroLink(): JSX.Element | null {
	const { t } = useTranslation("common");
	const visible = useAtomValue(newSessionGithubStarVisibleAtom);
	if (!visible) return null;
	return <GithubStarLink label={t("githubStar.label")} title={t("githubStar.title")} onClick={openAstraviaGithub} />;
}
