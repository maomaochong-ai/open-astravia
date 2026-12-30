import {
	BackgroundTaskStageView,
	BackgroundTasksSplitView,
	BackgroundTasksTabPanelView,
} from "@astravia-org/theme-ui/activity";
import { standaloneModeAtom } from "@shared/store/standalone-activity-atoms";
import { useAtomValue } from "jotai";
import { useBackgroundTasksTabPanelModel } from "../hooks/useBackgroundTasksTabPanelModel";

/** 独立模式下列表与详情并排；窄栏与浮窗放不下两栏，点开任务才弹出详情。 */
export function BackgroundTasksTabPanel(): JSX.Element {
	const standalone = useAtomValue(standaloneModeAtom);
	const model = useBackgroundTasksTabPanelModel({
		detail: standalone ? "beside" : "stage",
	});
	const list = {
		items: model.items,
		emptyLabel: model.emptyLabel,
		taskCountLabel: model.taskCountLabel,
		clearFinishedLabel: model.clearFinishedLabel,
		onClearFinished: model.onClearFinished,
		stopLabel: model.stopLabel,
		onStop: model.onStop,
		onSelectItem: model.onSelectItem,
	};

	if (standalone) {
		return (
			<BackgroundTasksSplitView
				{...list}
				selectedItem={model.selectedItem}
				outputText={model.selectedOutput}
				outputLoading={model.selectedOutputLoading}
				detailLabels={model.stageLabels}
			/>
		);
	}
	return (
		<>
			<BackgroundTasksTabPanelView {...list} />
			<BackgroundTaskStageView
				item={model.selectedItem}
				outputText={model.selectedOutput}
				outputLoading={model.selectedOutputLoading}
				labels={model.stageLabels}
				onClose={model.onCloseStage}
				onStop={model.onStop}
			/>
		</>
	);
}
