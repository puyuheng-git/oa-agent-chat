/**
 * 助手品牌资源（悬浮钮与聊天头像共用）。
 * 换图：替换 `public/branding/assistant-avatar.png`（保持文件名），或改下方路径段。
 */
const base = (import.meta.env.BASE_URL || '/').replace(/\/?$/, '/')

export const ASSISTANT_AVATAR_URL = `${base}branding/assistant-avatar.png`

export const ASSISTANT_AVATAR_ALT = 'OA 智能助手'
