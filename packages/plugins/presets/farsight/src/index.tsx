import { definePlugin } from "@astravia-org/plugin-sdk";
import { FarsightActivityPanel } from "./activity-panel";
import { FarsightActivityStore, setFarsightActivityStore } from "./activity-store";
import { FarsightCapsule } from "./capsule";
import { FarsightCompanion } from "./companion";
import { createFarsightRepository, setFarsightRepository } from "./repository";
import { setFarsightRuntime } from "./runtime";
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

export default definePlugin({
	activate(ctx) {
		const repository = createFarsightRepository(ctx.storage);
		setFarsightRepository(repository);
		const store = new FarsightActivityStore();
		setFarsightActivityStore(store);
		const companion = new FarsightCompanion({
			desktopControl: ctx.desktopControl,
			ai: ctx.ai,
			repository,
			store,
			locale: () => ctx.i18n.locale,
			openExternal: (url) => {
				void ctx.ui.openExternal(url);
			},
			speak: speakLocally,
		});
		setFarsightRuntime({ companion, store });

		ctx.ui.registerActivityTab({
			id: "activity",
			label: "%tab.label%",
			icon: <span className="icon-[solar--eye-linear] h-4 w-4" />,
			component: FarsightActivityPanel,
			scope_use: ["conversation", "project", "im-claw", "cli"],
			defaultWidth: 420,
			initiallyVisible: true,
		});
		ctx.ui.registerGlobalSlot({ id: "capsule", component: FarsightCapsule });

		return () => {
			companion.cancel();
			setFarsightRuntime(null);
			setFarsightActivityStore(null);
			setFarsightRepository(null);
		};
	},
});
