import { existsSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { installPluginFromPath, previewPluginPackage } from "../../plugins/plugin-catalog.js";
import { importSkillArchive } from "../../skills/skill-import.js";
import { getSkillBaseDir, readSkillsManifest } from "../../skills/skill-service.js";
import { readAbilityLedger, recordAbilityInstall } from "../ability-ledger.js";
import { getOpenMarketplaceManager } from "../open-marketplace/open-marketplace-manager.js";
import { GitHubInstallService } from "./github-install-service.js";

let service: GitHubInstallService | undefined;

export function getGitHubInstallService(appVersion: string): GitHubInstallService {
	service ??= new GitHubInstallService({
		stagingDir: join(getAstraviaHomePath(), "tmp", "github-install"),
		previewPlugin: previewPluginPackage,
		installPlugin: installPluginFromPath,
		importSkill: importSkillArchive,
		hasSkill: (name) => Boolean(readSkillsManifest()[name]) || existsSync(join(getSkillBaseDir(), name)),
		readLedger: readAbilityLedger,
		recordInstall: recordAbilityInstall,
		communityBlocks: () => getOpenMarketplaceManager(appVersion).communityBlocks(),
	});
	return service;
}
