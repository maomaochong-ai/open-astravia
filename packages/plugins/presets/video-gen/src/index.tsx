import { definePlugin } from "@astravia-org/plugin-sdk";
import { createVideoRepository } from "./video-repository";
import {
	pendingVideoPreviewCard,
	setVideoUiRuntime,
	VIDEO_PREVIEW_CARD_TYPE,
	VideoHistoryPanel,
	VideoPreviewCard,
} from "./video-ui";
import { registerVideoTools } from "./video-tools";
import "./style.css";

const HISTORY_TAB_ID = "history";

export default definePlugin({
	activate(ctx) {
		// Keep the context for live components; StrictMode double-load can race deactivate().
		const repository = createVideoRepository(ctx.storage);
		setVideoUiRuntime(ctx, repository);
		registerVideoTools(ctx, repository);
		ctx.ui.registerInputAction({
			id: "video-mode",
			label: "%action.videoMode.label%",
			icon: <span className="icon-[solar--video-frame-play-horizontal-linear] h-3.5 w-3.5" />,
			scope_use: ["conversation", "project", "im-claw", "cli"],
			requiresActiveTool: "generate_video",
			decoratePrompt: () => ({
				instructions: [
					"The user enabled video creation for this turn. Produce an actual video instead of only describing one. " +
						"Use generate_video for a new clip, or generate_video with sourceVideoId when the request modifies a recent generated video.",
				],
			}),
		});
		ctx.ui.registerCardRenderer({
			type: VIDEO_PREVIEW_CARD_TYPE,
			component: VideoPreviewCard,
			title: "%card.videoPreview.title%",
			icon: <span className="icon-[solar--video-frame-play-horizontal-linear] h-3.5 w-3.5" />,
			pendingFor: pendingVideoPreviewCard,
		});
		ctx.ui.registerActivityTab({
			id: HISTORY_TAB_ID,
			label: "%tab.history.label%",
			icon: <span className="icon-[solar--video-frame-play-horizontal-linear] h-4 w-4" />,
			component: VideoHistoryPanel,
			scope_use: ["conversation", "project", "im-claw", "cli"],
			initiallyVisible: false,
		});
	},
});
