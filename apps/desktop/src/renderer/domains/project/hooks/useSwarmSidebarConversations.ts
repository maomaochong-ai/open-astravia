import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopSwarmSidebarConversation } from "../../../../shared/sidebar-conversation";

export function useSwarmSidebarConversations(): {
	readonly conversations: readonly DesktopSwarmSidebarConversation[];
	readonly loading: boolean;
} {
	const [conversations, setConversations] = useState<readonly DesktopSwarmSidebarConversation[]>([]);
	const [loading, setLoading] = useState(true);
	const requestRevisionRef = useRef(0);

	const load = useCallback(() => {
		const requestRevision = ++requestRevisionRef.current;
		void window.astravia.agentSwarm
			.listSidebar()
			.then((next) => {
				if (requestRevisionRef.current === requestRevision) setConversations(next);
			})
			.catch(() => undefined)
			.finally(() => {
				if (requestRevisionRef.current === requestRevision) setLoading(false);
			});
	}, []);

	useEffect(() => {
		load();
		return () => {
			requestRevisionRef.current += 1;
		};
	}, [load]);

	return { conversations, loading };
}
