import zhAbilities from "./locales/zh/abilities.json";
import zhAgentSwarm from "./locales/zh/agent-swarm.json";
import zhAgentTeams from "./locales/zh/agent-teams.json";
import zhAutomation from "./locales/zh/automation.json";
import zhBatchTasks from "./locales/zh/batch-tasks.json";
import zhChat from "./locales/zh/chat.json";
import zhCommon from "./locales/zh/common.json";
import zhMain from "./locales/zh/main.json";
import zhMessage from "./locales/zh/message.json";
import zhPet from "./locales/zh/pet.json";
import zhProject from "./locales/zh/project.json";
import zhSettings from "./locales/zh/settings.json";
import zhSkills from "./locales/zh/skills.json";

export const zhResources = {
	common: zhCommon,
	main: zhMain,
	chat: zhChat,
	project: zhProject,
	pet: zhPet,
	settings: zhSettings,
	message: zhMessage,
	skills: zhSkills,
	abilities: zhAbilities,
	"batch-tasks": zhBatchTasks,
	automation: zhAutomation,
	"agent-teams": zhAgentTeams,
	"agent-swarm": zhAgentSwarm,
} as const;
