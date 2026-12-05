import { cn } from "@shared/lib/utils";
import { AddProjectMenuTrigger } from "./AddProjectMenuTrigger";
import { AddProjectSplash } from "./AddProjectSplash";
import type { AddProjectMenuProps } from "./types";
import { useAddProjectMenuModel } from "./useAddProjectMenuModel";

/**
 * 「添加项目」入口：图标按钮 + 统一的 Splash。
 *
 * `reveal` 决定图标按钮在标题行上是常驻还是悬停才出现——还没有项目时必须常驻，
 * 否则「从这里开始」无处可点；有项目后收成悬停，免得常驻的「+」抢标题行的位置。
 */
export function AddProjectMenu({
	className,
	iconClassName,
	reveal = "hover",
	variant = "icon",
}: AddProjectMenuProps): JSX.Element {
	const model = useAddProjectMenuModel();
	return (
		<>
			<div className={cn("relative", className)}>
				<AddProjectMenuTrigger
					open={model.open}
					onClick={model.openSplash}
					variant={variant}
					reveal={reveal}
					iconClassName={iconClassName}
				/>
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
