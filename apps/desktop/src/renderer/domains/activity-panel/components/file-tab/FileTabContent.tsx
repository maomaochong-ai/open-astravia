import { FilesPanel } from "@domains/file-explorer/components/FilesPanel";
import { FilePreviewView } from "@domains/file-preview/components/FilePreviewView";
import { FileTabContentView } from "@astravia-org/theme-ui/activity/FileTabContentView";
import { openFilePreviewTabAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useCallback } from "react";
import { useActivityWorkspace } from "../../registry/context";
import { useFileTabContentModel } from "../../hooks/useFileTabContentModel";

interface FileTabContentProps {
	cwd: string | null;
}

export function FileTabContent({ cwd }: FileTabContentProps): JSX.Element {
	const model = useFileTabContentModel(cwd);
	const workspace = useActivityWorkspace();
	const openFilePreviewTab = useSetAtom(openFilePreviewTabAtom);
	const onOpenInNewTab = useCallback(
		(item: { path?: string; name: string }) => {
			if (!item.path) return;
			openFilePreviewTab({ workspaceId: workspace.id, path: item.path, name: item.name });
		},
		[openFilePreviewTab, workspace.id],
	);

	return (
		<FileTabContentView
			showTree={model.showTree}
			showPreview={model.showPreview}
			treeWidth={model.treeWidth}
			onTreeResize={model.onTreeResize}
			tree={
				<FilesPanel
					cwd={cwd}
					focusPath={model.previewPath}
					revealRequest={model.locateRequest}
					onOpenInNewTab={onOpenInNewTab}
				/>
			}
			preview={
				model.showPreview && model.previewCtx ? (
					model.previewMounted ? (
						<FilePreviewView
							ctx={model.previewCtx}
							onPrev={model.goPrev}
							onNext={model.goNext}
							onClose={model.closePreview}
							canPrev={model.canPrev}
							canNext={model.canNext}
							enableKeyboard
							onToggleSidebar={model.toggleTree}
							sidebarCollapsed={model.treeCollapsed}
							onLocate={model.locate}
						/>
					) : (
						<div className="flex min-h-0 flex-1" />
					)
				) : null
			}
		/>
	);
}
