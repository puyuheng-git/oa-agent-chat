/**
 * 将 OA 页面菜单路径或标题格式化为聊天附带展示文案。
 */
export function formatPageAttachLabel(
  menuPath?: string[] | null,
  title?: string | null,
): string {
  const segments = (menuPath ?? []).filter((segment) => segment !== '')
  const pathLabel = segments.join(' / ')
  if (pathLabel !== '') {
    return pathLabel
  }
  const trimmedTitle = title?.trim() ?? ''
  if (trimmedTitle !== '') {
    return trimmedTitle
  }
  return '当前 OA 页面'
}