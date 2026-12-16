/** Astravia 的开源仓库与反馈入口：Star 引导、关于页与「去 GitHub」类入口共用一处。 */
export const ASTRAVIA_GITHUB_URL = "https://github.com/maomaochong-ai/open-astravia";
export const ASTRAVIA_ISSUES_URL = `${ASTRAVIA_GITHUB_URL}/issues`;

/** 在系统浏览器里打开 Astravia 的 GitHub 仓库。 */
export function openAstraviaGithub(): void {
	void window.astravia.shell.openExternal(ASTRAVIA_GITHUB_URL);
}
