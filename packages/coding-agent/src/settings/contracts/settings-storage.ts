import type { SettingsScope } from "./settings-document.js";

export interface SettingsStoragePort {
	/** Read the current contents without taking the write lock when the backend supports it. */
	read?(scope: SettingsScope): string | undefined;
	withLock(scope: SettingsScope, operation: (current: string | undefined) => string | undefined): void;
}
