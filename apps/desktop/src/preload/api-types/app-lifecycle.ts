export interface DesktopAppLifecycleApi {
	/** 本次应用启动的标识，界面重载时不变；取不到时为 null。 */
	readonly launchId: string | null;
	reportRendererBootPainted(): void;
	reportRendererContentPainted(): void;
	whenReady(): Promise<void>;
	setRendererSuspensionBlocked(blocked: boolean): void;
	reportRendererIpcReady(): void;
}
