import {
	DOMAIN_SKILL_CAPABILITIES,
	type InstalledSkill,
	type SkillInfo,
	type SkillSetEnabledResult,
	type SkillType,
	type SwarmSkillDeleteResult,
	type SwarmSkillDocument,
} from "@astravia-org/capability-sdk";
import type { PluginCapabilitySessionAccess } from "../types.js";

export const pluginSkillMethods = {
	listSkills(this: PluginCapabilitySessionAccess, sessionId: string, cwd?: string): Promise<SkillInfo[]> {
		return this.client(sessionId, { official: true }).invoke(DOMAIN_SKILL_CAPABILITIES.LIST, {
			...(cwd === undefined ? {} : { cwd }),
		});
	},

	listInstalledSkills(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
	): Promise<Record<string, InstalledSkill>> {
		return this.client(sessionId, { official: true }).invoke(DOMAIN_SKILL_CAPABILITIES.LIST_INSTALLED, {});
	},

	async setSkillEnabled(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		name: string,
		enabled: boolean,
	): Promise<SkillSetEnabledResult> {
		const manifest = await this.client(sessionId, { official: true }).invoke(
			DOMAIN_SKILL_CAPABILITIES.LIST_INSTALLED,
			{},
		);
		const entry = manifest[name];
		if (!entry) throw new Error(`Installed skill not found: ${name}`);
		if (entry.enabled === enabled) return { name, enabled };
		return this.client(sessionId, { official: true }).invoke(DOMAIN_SKILL_CAPABILITIES.SET_ENABLED, {
			name,
			enabled,
		});
	},

	async uninstallSkill(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		name: string,
		type?: SkillType,
	): Promise<undefined> {
		const manifest = await this.client(sessionId, { official: true }).invoke(
			DOMAIN_SKILL_CAPABILITIES.LIST_INSTALLED,
			{},
		);
		const entry = manifest[name];
		if (!entry) throw new Error(`Installed skill not found: ${name}`);
		const resolvedType = type ?? "skill";
		return this.client(sessionId, { official: true }).invoke(DOMAIN_SKILL_CAPABILITIES.UNINSTALL, {
			name,
			type: resolvedType,
		});
	},

	readSwarmSkill(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		name: string,
	): Promise<SwarmSkillDocument | null> {
		return this.client(sessionId, { official: true }).invoke(DOMAIN_SKILL_CAPABILITIES.SWARM_READ, { name });
	},

	createSwarmSkill(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		input: unknown,
	): Promise<SwarmSkillDocument> {
		const parsed = DOMAIN_SKILL_CAPABILITIES.SWARM_CREATE.parseInput(input);
		return this.client(sessionId, { official: true }).invoke(DOMAIN_SKILL_CAPABILITIES.SWARM_CREATE, parsed);
	},

	updateSwarmSkill(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		input: unknown,
	): Promise<SwarmSkillDocument> {
		const parsed = DOMAIN_SKILL_CAPABILITIES.SWARM_UPDATE.parseInput(input);
		return this.client(sessionId, { official: true }).invoke(DOMAIN_SKILL_CAPABILITIES.SWARM_UPDATE, parsed);
	},

	deleteSwarmSkill(
		this: PluginCapabilitySessionAccess,
		sessionId: string,
		name: string,
	): Promise<SwarmSkillDeleteResult> {
		return this.client(sessionId, { official: true }).invoke(DOMAIN_SKILL_CAPABILITIES.SWARM_DELETE, { name });
	},
};

export type PluginSkillMethods = typeof pluginSkillMethods;
