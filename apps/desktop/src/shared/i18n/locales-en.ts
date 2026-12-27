import enAbilities from "./locales/en/abilities.json";
import enAgentSwarm from "./locales/en/agent-swarm.json";
import enAgentTeams from "./locales/en/agent-teams.json";
import enAutomation from "./locales/en/automation.json";
import enBatchTasks from "./locales/en/batch-tasks.json";
import enChat from "./locales/en/chat.json";
import enCommon from "./locales/en/common.json";
import enMain from "./locales/en/main.json";
import enMessage from "./locales/en/message.json";
import enPet from "./locales/en/pet.json";
import enProject from "./locales/en/project.json";
import enSettings from "./locales/en/settings.json";
import enSkills from "./locales/en/skills.json";

export const enResources = {
	common: enCommon,
	main: enMain,
	chat: enChat,
	project: enProject,
	pet: enPet,
	settings: enSettings,
	message: enMessage,
	skills: enSkills,
	abilities: enAbilities,
	"batch-tasks": enBatchTasks,
	automation: enAutomation,
	"agent-teams": enAgentTeams,
	"agent-swarm": enAgentSwarm,
} as const;
