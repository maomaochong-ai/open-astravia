import {
	SPACE_ICON_VALUES,
	SPACE_ICONS,
	spaceEditorAtom,
	spaceShowsSiblingProjects,
	spacesAtom,
} from "@shared/store/spaces";
import type { Space, SpaceIconValue } from "@shared/store/spaces";
import { SpaceEditorDialogView } from "@astravia-org/theme-ui/settings";
import { useLocation } from "@tanstack/react-router";
import { useAtom, useStore } from "jotai";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { moveSpaceItem, useSpaceNavigation } from "../hooks/useSpaceNavigation";

type SpaceEditor = NonNullable<ReturnType<typeof spaceEditorAtom.read>>;

export function SpaceEditorDialog(): JSX.Element | null {
	const [editor, setEditor] = useAtom(spaceEditorAtom);
	return editor ? <SpaceEditor key={editor.space?.id ?? "new"} editor={editor} onClose={() => setEditor(null)} /> : null;
}

function SpaceEditor({ editor, onClose }: { editor: SpaceEditor; onClose: () => void }): JSX.Element {
	const { t } = useTranslation("project");
	const store = useStore();
	const pathname = useLocation({ select: (location) => location.pathname });
	const switchSpace = useSpaceNavigation();
	const [name, setName] = useState(editor.space?.name ?? "");
	const [icon, setIcon] = useState<SpaceIconValue>(
		editor.space?.icon.kind === "solar" ? editor.space.icon.value : SPACE_ICON_VALUES[0],
	);
	const [siblingProjects, setSiblingProjects] = useState(editor.space ? spaceShowsSiblingProjects(editor.space) : true);
	const id = editor.space?.id;
	const canSave = Boolean(name.trim());
	const save = (): void => {
		if (!canSave) return;
		const space: Space = {
			id: id ?? crypto.randomUUID(),
			name: name.trim(),
			icon: { kind: "solar" as const, value: icon },
			...(siblingProjects ? {} : { siblingProjects: false }),
		};
		store.set(spacesAtom, (state) => ({
			...state,
			spaces: id
				? state.spaces.map((item) => {
						if (item.id !== id) return item;
						const { siblingProjects: _previous, ...rest } = item;
						return { ...rest, name: space.name, icon: space.icon, ...(siblingProjects ? {} : { siblingProjects: false }) };
					})
				: [...state.spaces, space],
		}));
		if (editor.move) moveSpaceItem(store, pathname, editor.move, space.id);
		else if (!id) void switchSpace(space.id);
		onClose();
	};
	return (
		<SpaceEditorDialogView
			labels={{
				title: t(id ? "workspace.edit" : "workspace.new"),
				description: t("workspace.editorDescription"),
				name: t("workspace.name"),
				namePlaceholder: t("workspace.name"),
				icon: t("workspace.icon"),
				siblingProjects: t("workspace.siblingProjects"),
				siblingProjectsDescription: t("workspace.siblingProjectsDescription"),
				cancel: t("workspace.cancel"),
				save: t("workspace.save"),
			}}
			name={name}
			icons={SPACE_ICON_VALUES.map((value) => ({
				value,
				label: t(`workspace.icons.${value}`),
				iconClassName: SPACE_ICONS[value],
			}))}
			selectedIcon={icon}
			siblingProjects={siblingProjects}
			canSave={canSave}
			onNameChange={setName}
			onSelectIcon={(value) => setIcon(value as SpaceIconValue)}
			onSiblingProjectsChange={setSiblingProjects}
			onCancel={onClose}
			onSave={save}
		/>
	);
}
