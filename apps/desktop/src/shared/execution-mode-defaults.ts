export const DESKTOP_DEFAULT_EXECUTION_MODE = "sandbox" as const;

/** 早于执行模式落盘的会话/批量项目文档缺字段时的历史语义。不要用于新建对象。 */
export const LEGACY_UNRECORDED_EXECUTION_MODE = "full-access" as const;
