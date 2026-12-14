/** OA iframe 与宿主页之间的 postMessage 约定（STD-009 对话壳）。 */

export const OA_MSG_RELAUNCH = 'oa-agent-chat:relaunch'
export const OA_MSG_RELAUNCH_ACK = 'oa-agent-chat:relaunch-ack'
export const OA_MSG_BACK = 'oa-agent-chat:back-to-oa'
/** 有待确认时通知宿主悬浮钮显示提醒（窗口关闭时可见） */
export const OA_MSG_CONFIRM_REMINDER = 'oa-agent-chat:confirm-reminder'
/** 非当前会话完成/失败未读，或关窗期间当前会话结束时通知悬浮钮 */
export const OA_MSG_TASK_REMINDER = 'oa-agent-chat:task-reminder'
/**
 * 挂件窗口尺寸：default 小窗、half 半屏（仅对话）、full 近全屏工作台。
 * iframe ↔ OA 双向：任一侧切换后通知对方同步。
 */
export const OA_MSG_SHELL_SIZE = 'oa-agent-chat:shell-size'

export type ShellSize = 'default' | 'half' | 'full'

export function postToOaParent(type: string, payload: Record<string, unknown> = {}): void {
  if (window.parent === window) return
  window.parent.postMessage({ type, ...payload }, '*')
}

/** 请求 OA 悬浮窗切换尺寸（仅 embed）。 */
export function notifyShellSize(size: ShellSize): void {
  postToOaParent(OA_MSG_SHELL_SIZE, { size })
}

export function parseShellSize(raw: unknown): ShellSize | null {
  return raw === 'default' || raw === 'half' || raw === 'full' ? raw : null
}

/** 同步待确认数量到 OA 悬浮挂件。 */
export function notifyConfirmReminder(count: number): void {
  const n = Math.max(0, Math.floor(Number(count) || 0))
  postToOaParent(OA_MSG_CONFIRM_REMINDER, { count: n, pending: n > 0 })
}

export function notifyTaskReminder(doneCount: number, failedCount: number): void {
  const done = Math.max(0, Math.floor(Number(doneCount) || 0))
  const failed = Math.max(0, Math.floor(Number(failedCount) || 0))
  postToOaParent(OA_MSG_TASK_REMINDER, {
    doneCount: done,
    failedCount: failed,
    pending: done + failed > 0,
  })
}

let relaunchInFlight: Promise<void> | null = null

/** embed 模式下请求 OA 宿主页重新签发 launch 并刷新 iframe；超时未 ack 则 reject。连点复用同一次请求。 */
export function requestOaRelaunch(timeoutMs = 5000): Promise<void> {
  if (window.parent === window) {
    return Promise.reject(new Error('not_embedded'))
  }
  if (relaunchInFlight) return relaunchInFlight
  relaunchInFlight = new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage)
      reject(new Error('relaunch_timeout'))
    }, timeoutMs)
    const onMessage = (ev: MessageEvent) => {
      const data = ev.data
      if (data && typeof data === 'object' && (data as { type?: string }).type === OA_MSG_RELAUNCH_ACK) {
        window.clearTimeout(timer)
        window.removeEventListener('message', onMessage)
        resolve()
      }
    }
    window.addEventListener('message', onMessage)
    postToOaParent(OA_MSG_RELAUNCH)
  }).finally(() => {
    relaunchInFlight = null
  })
  return relaunchInFlight
}

export function backToOa(): void {
  if (window.parent !== window) {
    postToOaParent(OA_MSG_BACK)
    return
  }
  if (window.history.length > 1) window.history.back()
}
