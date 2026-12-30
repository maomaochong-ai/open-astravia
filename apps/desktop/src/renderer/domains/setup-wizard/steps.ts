import { isCloudBuildEnabled } from "@/shared/feature-flags";

export type SetupWizardStepId = "languageAppearance" | "executionMode" | "login" | "welcome";

export interface GetSetupWizardStepsOptions {
	/** When true, omit the optional login step (already signed in). */
	readonly isLoggedIn?: boolean;
}

/**
 * 首次引导只处理外观、执行模式、登录与欢迎页。
 * macOS 系统权限统一放在设置页授权中心按需申请，避免启动阶段弹系统授权框挡住主界面。
 */
export function getSetupWizardSteps(options?: GetSetupWizardStepsOptions): readonly SetupWizardStepId[] {
	const base: readonly SetupWizardStepId[] = ["languageAppearance", "executionMode", "login", "welcome"];
	// lite 构建（无云服务）不引导登录；已登录用户同样跳过。
	if (!isCloudBuildEnabled() || options?.isLoggedIn) {
		return base.filter((step) => step !== "login");
	}
	return base;
}
