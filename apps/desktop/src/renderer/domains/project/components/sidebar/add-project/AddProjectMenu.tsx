import { cn } from "@shared/lib/utils";
import { AddProjectMenuTrigger } from "./AddProjectMenuTrigger";
import { AddProjectSplash } from "./AddProjectSplash";
import type { AddProjectMenuProps } from "./types";
import { useAddProjectMenuModel } from "./useAddProjectMenuModel";

export function AddProjectMenu({ className, variant = "icon", reveal = "always" }: AddProjectMenuProps): JSX.Element {
	const model = useAddProjectMenuModel();

	// hover 档：不占位时仍保留 DOM（键盘可达），只是视觉上淡出。
	const revealClass = reveal === "hover" ? "opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100" : "";
	return (
		<>
			<div className={cn("relative", revealClass, className)}>
				<AddProjectMenuTrigger open={model.open} onClick={model.openSplash} variant={variant} />
			</div>
			<AddProjectSplash
				open={model.open}
				step={model.step}
				items={model.items}
				onClose={model.closeSplash}
				onBack={model.backToRoot}
				isProjectNameTaken={model.isProjectNameTaken}
				onCreateProject={model.confirmNewProject}
				onCloned={model.confirmGitClone}
				onRemoteConfirm={model.confirmRemoteProject}
			/>
		</>
	);
}
