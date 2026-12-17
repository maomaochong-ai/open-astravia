/**
 * 私钥文件选择器的过滤扩展名，主进程与渲染进程共用这一份。
 *
 * 只作为选择器的初始过滤：用户常把密钥起成任意名字，所以界面必须同时提供「所有文件」一档，
 * 不能把它当校验条件。
 */
export const IDENTITY_FILE_EXTENSIONS: readonly string[] = ["pem", "key", "ppk"];
