import { definePlugin } from "@astravia-org/plugin-sdk";
import { FarsightActivityPanel } from "./activity-panel";
import { FarsightActivityStore, setFarsightActivityStore } from "./activity-store";
import { FarsightCapsule } from "./capsule";
import { FarsightCompanion } from "./companion";
import { FarsightGuideOverlay } from "./guide-overlay";
import {
	EOU_SERVICE_ID,
	ensureEouService,
	maybeEnsureEouService,
	stopEouService,
	syncEouService,
} from "./local-services";
import { setHostDownloadsHost } from "./model-downloads";
import { createFarsightRepository, setFarsightRepository } from "./repository";
import { setFarsightRuntime } from "./runtime";
import { setHostSpeechInput } from "./speech";
import "./style.css";

function speakLocally(text: string): void {
	try {
		const synthesis = window.speechSynthesis;
		if (!synthesis) return;
		synthesis.cancel();
		const utterance = new SpeechSynthesisUtterance(text);
		utterance.lang = /[\u4e00-\u9fff]/.test(text) ? "zh-CN" : "en-US";
		synthesis.speak(utterance);
	} catch {
		// 系统语音不可用时静默跳过，不影响执行。
	}
}

function FarsightGlobalSlot() {
	return (
		<>
			<FarsightGuideOverlay />
			<FarsightCapsule />
		</>
	);
}

export default definePlugin({
	activate(ctx) {
		const repository = createFarsightRepository(ctx.storage);
		setFarsightRepository(repository);
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		const companion = new FarsightCompanion({
			desktopControl: ctx.desktopControl,
			ai: ctx.ai,
			conversation: ctx.conversation,
			repository,
			store,
			locale: () => ctx.i18n.locale,
			openExternal: (url) => {
				void ctx.ui.openExternal(url);
			},
			speak: speakLocally,
		});
		const serviceDeps = { services: ctx.services, network: ctx.network, downloads: ctx.downloads };
		setFarsightRuntime({
			companion,
			store,
			speak: speakLocally,
			eouService: {
				ensure: async () => {
					await ensureEouService(serviceDeps);
				},
				stop: async () => {
					await stopEouService(serviceDeps);
				},
			},
		});
		setHostSpeechInput(ctx.speech);
		setHostDownloadsHost(ctx.downloads);
		const serviceSubscription = ctx.services.onStatusChange((status) => {
			if (status.serviceId === EOU_SERVICE_ID) void syncEouService(serviceDeps);
		});
		void maybeEnsureEouService(serviceDeps).catch(() => undefined);

		ctx.ui.registerActivityTab({
			id: "activity",
			label: "%tab.label%",
			icon: <span className="icon-[solar--eye-linear] h-4 w-4" />,
			component: FarsightActivityPanel,
			scope_use: ["conversation", "project", "im-claw", "cli"],
			defaultWidth: 420,
			initiallyVisible: true,
		});
		ctx.ui.registerGlobalSlot({
			id: "capsule",
			component: FarsightGlobalSlot,
		});

		return () => {
			companion.cancel();
			serviceSubscription.dispose();
			setHostSpeechInput(null);
			setHostDownloadsHost(null);
			setFarsightRuntime(null);
			setFarsightActivityStore(null);
			setFarsightRepository(null);
		};
	},
});
