import { type Ref } from 'vue'
import { hasTicket, refreshDelayMs, refreshSession } from '../api'

/** Shell 启动态；仅关心 ready / 非 ready 以决定是否续票。 */
export type SessionRefreshState = string

/**
 * 静默续票：到期前刷新 ticket；401 走 onExpire，其它错误短间隔重试。
 * 从 App.vue 抽出，避免与发消息/线程逻辑缠在一起。
 */
export function useSessionRefresh(options: {
  state: Ref<SessionRefreshState>
  onExpire: () => void
}) {
  let sessionRefreshTimer: number | undefined

  function clearSessionRefresh() {
    if (sessionRefreshTimer !== undefined) {
      window.clearTimeout(sessionRefreshTimer)
      sessionRefreshTimer = undefined
    }
  }

  function scheduleSessionRefresh(expiresIn: number) {
    clearSessionRefresh()
    const delay = refreshDelayMs(expiresIn)
    sessionRefreshTimer = window.setTimeout(async () => {
      sessionRefreshTimer = undefined
      if (options.state.value !== 'ready' || !hasTicket()) return
      try {
        const r = await refreshSession()
        scheduleSessionRefresh(r.expires_in)
      } catch (e) {
        const status = (e as { status?: number }).status
        if (status === 401) options.onExpire()
        else scheduleSessionRefresh(60)
      }
    }, delay)
  }

  return { scheduleSessionRefresh, clearSessionRefresh }
}
