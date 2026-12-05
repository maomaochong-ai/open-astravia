import { SplashFooter, SplashInputHeader, SplashNotice } from "@astravia-org/theme-ui/overlays";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useEscapeKey } from "./useEscapeKey";

interface AddProjectNameStepProps {
	onConfirm: (name: string) => void;
	onBack: () => void;
	/**
	 * 已被占用的项目名；命中时在确认那一刻拦下，否则重名会静默复用旧项目。
	 * 第二个参数是正在添加的项目路径：重新添加已登记的目录时，它自己的名字不算重名。
	 */
	isNameTaken: (name: string) => boolean;
	/** 预填的名字。远程项目预填目录名，用户可以直接回车，也可以改。 */
	initialName?: string;
	icon?: string;
	label?: string;
	/** 输入框下方的说明；出错时被错误信息替换。 */
	description?: string;
	submitHint?: string;
}

/** 项目命名：头部变成项目名输入框。新建项目与从远程主机添加共用这一步，校验规则一致。 */
export function AddProjectNameStep({
	onConfirm,
	onBack,
	isNameTaken,
	initialName = "",
	icon = "icon-[solar--add-folder-linear]",
	label,
	description,
	submitHint,
}: AddProjectNameStepProps): JSX.Element {
	const { t } = useTranslation("project");
	const [name, setName] = useState(initialName);
	const [error, setError] = useState("");
	useEscapeKey(onBack);

	const submit = (): void => {
		const trimmed = name.trim();
		if (!trimmed) return setError(t("newProjectDialog.emptyError"));
		// `.` 与 `..` 过得了字符检查，却不是能建出来的目录名。
		if (/[/\\:*?"<>|]/.test(trimmed) || trimmed === "." || trimmed === "..") {
			return setError(t("newProjectDialog.invalidError"));
		}
		if (isNameTaken(trimmed)) return setError(t("newProjectDialog.duplicateError"));
		onConfirm(trimmed);
	};

	return (
		<>
			<SplashInputHeader
				icon={icon}
				label={label ?? t("newProjectDialog.title")}
				placeholder={t("newProjectDialog.placeholder")}
				value={name}
				invalid={Boolean(error)}
				backLabel={t("addProjectSplash.back")}
				onBack={onBack}
				onChange={(value) => {
					setName(value);
					setError("");
				}}
				onSubmit={submit}
				// 预填的名字整段选中：想改名直接打字覆盖，不想改直接回车。
				inputProps={initialName ? { onFocus: (event) => event.currentTarget.select() } : undefined}
			/>
			<SplashNotice tone={error ? "error" : "muted"}>
				{error || description || t("newProjectDialog.description")}
			</SplashNotice>
			<SplashFooter>
				<span>{submitHint ?? t("addProjectSplash.hintCreate")}</span>
				<span className="ml-auto">{t("addProjectSplash.hintBack")}</span>
			</SplashFooter>
		</>
	);
}
