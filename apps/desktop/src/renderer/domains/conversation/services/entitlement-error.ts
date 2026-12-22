/**
 * 企业管理后台的模型权限 / 组织状态限制（40201 未开通模型权限、40202 订阅停用等）。
 * 这些错误常带 403 状态码，若不先识别会被归成「密钥无效」，让用户去改自己的密钥。
 */
const ENTITLEMENT =
	/40201|40202|尚未开通模型调用权限|当前套餐不含模型能力|订阅已停用|组织已停用|首次登录须先修改初始密码/i;

export function isEntitlementError(text: string): boolean {
	return ENTITLEMENT.test(text);
}
