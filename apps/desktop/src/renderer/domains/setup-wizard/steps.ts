import { isMac } from "@shared/lib/platform";
import { isCloudBuildEnabled } from "@/shared/feature-flags";

export type SetupWizardStepId = "permissions" | "languageAppearance" | "executionMode" | "login" | "welcome";

export interface GetSetupWizardStepsOptions {
	/** When true, omit the optional login step (already signed in). */
	readonly isLoggedIn?: boolean;
}

/** macOS: language/appearance → permissions → executionMode → login → welcome; other platforms skip permissions. */
export function getSetupWizardSteps(options?: GetSetupWizardStepsOptions): readonly SetupWizardStepId[] {
	const base: readonly SetupWizardStepId[] = isMac
		? ["languageAppearance", "permissions", "executionMode", "login", "welcome"]
		: ["languageAppearance", "executionMode", "login", "welcome"];
	// lite 构建（无云服务）不引导登录；已登录用户同样跳过。
	if (!isCloudBuildEnabled() || options?.isLoggedIn) {
		return base.filter((step) => step !== "login");
	}
	return base;
}
