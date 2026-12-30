/** 桌面端能展示赞助商的位置。官网等其它位置由各自的消费方读取，不下发给界面。 */
export type SponsorPlacement = "provider-card" | "update" | "welcome";

export interface SponsorText {
	zh: string;
	en: string;
}

export interface SponsorInfo {
	id: string;
	name: string;
	/** 默认的一句话介绍。 */
	tagline: SponsorText;
	/** data URL。 */
	icon: string;
	/** 对应的预设服务商 ID；没有可启用的模型服务时不带。 */
	providerId?: string;
	/** 各展示位的跳转链接和专用文案（不写就用 `tagline`）；没有的位置不展示。 */
	placements: Partial<Record<SponsorPlacement, { url: string; text?: SponsorText }>>;
	/** 用户已经配置了这家的模型服务，不必再向他推荐。 */
	configured: boolean;
}

export interface DesktopSponsorsApi {
	/** 当前在展示期内的赞助商。只读本地缓存，不等网络。 */
	list(): Promise<SponsorInfo[]>;
	/** 远程配置有变化。返回取消函数。 */
	onChanged(handler: () => void): () => void;
}
