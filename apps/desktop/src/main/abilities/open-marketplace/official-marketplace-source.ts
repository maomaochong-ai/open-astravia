/**
 * Astravia 官方能力市场坐标。
 *
 * 发行方可以用 `ASTRAVIA_OPEN_MARKETPLACE_REPOSITORY` 把内置来源替换成自己的 fork；
 * 未配置时客户端始终注册官方源。内置来源属于发行方，用户不可删除、不可停用。
 */

/** 内置来源的固定 id：缓存目录、升级对账和默认 IPC 参数都以它为准。 */
export const DEFAULT_MARKETPLACE_SOURCE_ID = "astravia-official";
export const OFFICIAL_MARKETPLACE_REPOSITORY = "https://github.com/maomaochong-ai/astravia-official-marketplace";
export const OFFICIAL_MARKETPLACE_NAME = "Astravia Official";
export const OFFICIAL_MARKETPLACE_REF = "gh-pages";

/**
 * 社区索引（ADR-0201）：收录所有带 `astravia-plugin` topic 的公开仓库，条目未经审核。
 * 只随官方发行注册；fork 发行替换官方源后不会带上它。用户可以停用，不能删除。
 */
export const COMMUNITY_MARKETPLACE_SOURCE_ID = "astravia-community";
export const COMMUNITY_MARKETPLACE_REPOSITORY = "https://github.com/maomaochong-ai/astravia-community";
export const COMMUNITY_MARKETPLACE_NAME = "Astravia Community";
export const COMMUNITY_MARKETPLACE_REF = "plugins-index";
