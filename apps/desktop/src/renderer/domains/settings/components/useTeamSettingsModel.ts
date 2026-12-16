import {
	createTeam,
	fetchMyTeams,
	fetchTeamDetail,
	joinTeam,
	leaveTeam,
	removeTeamMember,
	resetTeamInviteCode,
	type TeamDetailVO,
	type TeamVO,
} from "@shared/lib/api";
import { authSignedInAtom } from "@shared/store/atoms";
import { useAtomValue } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

export interface TeamSettingsLabels {
	loginRequired: string;
	description: string;
	members: string;
	joinViaCode: string;
	codeLabel: string;
	ownerRole: string;
	adminRole: string;
	memberRole: string;
	backToList: string;
	resetCode: string;
	memberCount: (count: number) => string;
	createTitle: string;
	createPlaceholder: string;
	createFailed: string;
	creating: string;
	createButton: string;
	joinTitle: string;
	joinPlaceholder: string;
	joinFailed: string;
	joining: string;
	joinButton: string;
	cancel: string;
}

export interface TeamSettingsModel {
	signedIn: boolean;
	teams: TeamVO[];
	selectedTeam: TeamDetailVO | null;
	createOpen: boolean;
	joinOpen: boolean;
	loading: boolean;
	labels: TeamSettingsLabels;
	setCreateOpen: (open: boolean) => void;
	setJoinOpen: (open: boolean) => void;
	onSelectTeam: (teamId: number) => Promise<void>;
	onBack: () => void;
	onRefreshSelectedTeam: () => Promise<void>;
	onResetInviteCode: () => Promise<void>;
	onRemoveMember: (userId: number) => Promise<void>;
	onLeaveTeam: () => Promise<void>;
	onCreateTeam: (name: string) => Promise<void>;
	onJoinTeam: (code: string) => Promise<void>;
}

export function useTeamSettingsModel(): TeamSettingsModel {
	const { t } = useTranslation("settings");
	const signedIn = useAtomValue(authSignedInAtom);
	const [teams, setTeams] = useState<TeamVO[]>([]);
	const [selectedTeam, setSelectedTeam] = useState<TeamDetailVO | null>(null);
	const [createOpen, setCreateOpen] = useState(false);
	const [joinOpen, setJoinOpen] = useState(false);
	const loading = false;

	const refresh = useCallback(async () => {
		if (!signedIn) return;
		const list = await fetchMyTeams();
		setTeams(list);
	}, [signedIn]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	const handleSelectTeam = useCallback(
		async (teamId: number) => {
			if (!signedIn) return;
			const detail = await fetchTeamDetail(teamId);
			setSelectedTeam(detail);
		},
		[signedIn],
	);

	const handleRefreshSelectedTeam = useCallback(async () => {
		if (!signedIn || !selectedTeam) return;
		await refresh();
		const updated = await fetchTeamDetail(selectedTeam.id);
		setSelectedTeam(updated);
	}, [refresh, selectedTeam, signedIn]);

	const handleResetInviteCode = useCallback(async () => {
		if (!signedIn || !selectedTeam) return;
		await resetTeamInviteCode(selectedTeam.id);
		await handleRefreshSelectedTeam();
	}, [handleRefreshSelectedTeam, selectedTeam, signedIn]);

	const handleRemoveMember = useCallback(
		async (userId: number) => {
			if (!signedIn || !selectedTeam) return;
			await removeTeamMember(selectedTeam.id, userId);
			await handleRefreshSelectedTeam();
		},
		[handleRefreshSelectedTeam, selectedTeam, signedIn],
	);

	const handleLeaveTeam = useCallback(async () => {
		if (!signedIn || !selectedTeam) return;
		await leaveTeam(selectedTeam.id);
		setSelectedTeam(null);
	}, [selectedTeam, signedIn]);

	const handleCreateTeam = useCallback(
		async (name: string) => {
			if (!signedIn) return;
			await createTeam(name);
			await refresh();
			setCreateOpen(false);
		},
		[refresh, signedIn],
	);

	const handleJoinTeam = useCallback(
		async (code: string) => {
			if (!signedIn) return;
			await joinTeam(code);
			await refresh();
			setJoinOpen(false);
		},
		[refresh, signedIn],
	);

	return {
		signedIn,
		teams,
		selectedTeam,
		createOpen,
		joinOpen,
		loading,
		labels: {
			loginRequired: t("loginRequiredTeam"),
			description: t("teamCreateOrJoin", { members: t("teamMembers") }),
			members: t("teamMembers"),
			joinViaCode: t("teamJoinViaCode", { codeLabel: t("teamCodeLabel") }),
			codeLabel: t("teamCodeLabel"),
			ownerRole: t("teamOwner"),
			adminRole: t("teamAdmin"),
			memberRole: t("teamMember"),
			backToList: t("teamBackTo"),
			resetCode: t("teamResetCode"),
			memberCount: (count: number) => t("teamMemberCount", { count }),
			createTitle: t("teamCreate"),
			createPlaceholder: t("teamNamePlaceholder"),
			createFailed: t("teamCreateFailed"),
			creating: t("teamCreating"),
			createButton: t("teamCreateBtn"),
			joinTitle: t("teamJoin"),
			joinPlaceholder: t("teamCodePlaceholder"),
			joinFailed: t("teamJoinFailed"),
			joining: t("teamJoining"),
			joinButton: t("teamJoinBtn"),
			cancel: t("cancel"),
		},
		setCreateOpen,
		setJoinOpen,
		onSelectTeam: handleSelectTeam,
		onBack: () => setSelectedTeam(null),
		onRefreshSelectedTeam: handleRefreshSelectedTeam,
		onResetInviteCode: handleResetInviteCode,
		onRemoveMember: handleRemoveMember,
		onLeaveTeam: handleLeaveTeam,
		onCreateTeam: handleCreateTeam,
		onJoinTeam: handleJoinTeam,
	};
}
