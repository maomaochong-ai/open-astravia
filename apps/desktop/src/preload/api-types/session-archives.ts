import type { SessionArchivesSnapshot } from "../../shared/session-archives.js";

export interface DesktopSessionArchivesApi {
	list: () => Promise<SessionArchivesSnapshot>;
	set: (input: { path: string; archived: boolean; title?: string }) => Promise<SessionArchivesSnapshot>;
	forget: (paths: readonly string[]) => Promise<SessionArchivesSnapshot>;
	onChanged: (listener: (snapshot: SessionArchivesSnapshot) => void) => () => void;
}
