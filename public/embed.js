/*
 * OA 智能助手悬浮挂件。OA 页面引入方式见 docs/ops/user-guide.md §4。
 *
 *   <script>window.oaAgentConfig = { hostUrl: '/general/ds/agent/assistant_host.php?mode=embed' }</script>
 *   <script src="https://agent.example.com/embed.js" charset="utf-8" defer></script>
 *
 * 脚本不携带任何身份或密钥：窗口首次打开时 iframe 请求 OA 服务端 hostUrl，由 OA 校验登录、签发断言、
 * 换取一次性 launch_code 后 302 到 Agent 对话页。保持 ES5 语法以兼容老旧 OA 浏览器。
 *
 * 悬浮钮头像与对话页共用 branding/assistant-avatar.png（相对本脚本目录；换图替换该文件即可）。
 */
(function () {
  if (window.__oaAgentEmbedLoaded) return
  window.__oaAgentEmbedLoaded = true

  var cfg = window.oaAgentConfig || {}
  if (!cfg.hostUrl) {
    if (window.console) console.warn('[oa-agent] 未配置 window.oaAgentConfig.hostUrl，挂件未加载')
    return
  }
  var title = cfg.title || 'OA 智能助手'
  var color = cfg.primaryColor || '#1C64F2'
  var width = cfg.width || '24rem'
  var height = cfg.height || '40rem'
  var right = cfg.right || '1.5rem'
  var bottom = cfg.bottom || '1.5rem'
  /** 与对话页共用：public/branding/assistant-avatar.png；须相对 embed.js 解析，避免落到 OA 域名 */
  var avatarUrl = resolveAvatarUrl()
  /** 重新进入最短间隔，避免连点并发换码导致「助手暂不可用」 */
  var RELAUNCH_COOLDOWN_MS = 2000

  function resolveAvatarUrl() {
    var script = document.currentScript
    var src = script && script.src ? script.src : ''
    if (!src) {
      var list = document.getElementsByTagName('script')
      for (var i = list.length - 1; i >= 0; i--) {
        var s = list[i].src || ''
        if (/embed\.js(\?|#|$)/.test(s)) {
          src = s
          break
        }
      }
    }
    var base = src ? src.replace(/[^\/]+(\?.*)?(#.*)?$/, '') : ''
    return base + 'branding/assistant-avatar.png'
  }

  var BTN_SIZE = 75
  var DRAG_THRESHOLD = 5
  var POS_STORAGE_KEY = 'oa-agent-bubble-pos'

  var css =
    '#oa-agent-bubble-button{position:fixed;right:' + right + ';bottom:' + bottom + ';width:' + BTN_SIZE + 'px;height:' + BTN_SIZE + 'px;' +
    'border-radius:50%;border:0;background:#fff;cursor:grab;z-index:2147483646;' +
    'box-shadow:0 4px 12px rgba(0,0,0,.25);padding:0;overflow:visible;line-height:0;' +
    'touch-action:none;-webkit-user-select:none;user-select:none}' +
    '#oa-agent-bubble-button.oa-agent-dragging{cursor:grabbing}' +
    '#oa-agent-bubble-button img{width:100%;height:100%;object-fit:cover;display:block;border-radius:50%;' +
    'pointer-events:none;-webkit-user-drag:none}' +
    '#oa-agent-bubble-button.oa-agent-confirm-pending{box-shadow:0 4px 14px rgba(247,144,9,.45),0 0 0 2px rgba(247,144,9,.35)}' +
    '#oa-agent-bubble-button .oa-agent-confirm-dot{display:none;position:absolute;top:4px;right:4px;min-width:18px;height:18px;' +
    'padding:0 5px;border-radius:999px;background:#F79009;color:#fff;font:700 11px/18px system-ui,"Microsoft YaHei",sans-serif;' +
    'text-align:center;box-shadow:0 0 0 2px #fff;box-sizing:border-box}' +
    '#oa-agent-bubble-button.oa-agent-confirm-pending .oa-agent-confirm-dot{display:inline-block}' +
    '@keyframes oa-agent-confirm-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}' +
    '#oa-agent-bubble-button.oa-agent-confirm-pending{animation:oa-agent-confirm-pulse 1.6s ease-in-out infinite}' +
    '#oa-agent-bubble-button.oa-agent-task-pending{box-shadow:0 4px 14px rgba(18,183,106,.4),0 0 0 2px rgba(18,183,106,.3)}' +
    '#oa-agent-bubble-button.oa-agent-task-pending.oa-agent-task-has-failed{box-shadow:0 4px 14px rgba(240,68,56,.4),0 0 0 2px rgba(240,68,56,.3)}' +
    '#oa-agent-bubble-button .oa-agent-task-dot{display:none;position:absolute;top:4px;left:4px;min-width:18px;height:18px;' +
    'padding:0 5px;border-radius:999px;background:#12B76A;color:#fff;font:700 11px/18px system-ui,"Microsoft YaHei",sans-serif;' +
    'text-align:center;box-shadow:0 0 0 2px #fff;box-sizing:border-box}' +
    '#oa-agent-bubble-button.oa-agent-task-has-failed .oa-agent-task-dot{background:#F04438}' +
    '#oa-agent-bubble-button.oa-agent-task-pending .oa-agent-task-dot{display:inline-block}' +
    '#oa-agent-bubble-window{position:fixed;left:50%;top:50%;right:auto;bottom:auto;' +
    '-webkit-transform:translate(-50%,-50%);transform:translate(-50%,-50%);' +
    'width:' + width + ';height:' + height + ';max-height:calc(100vh - 2rem);max-width:calc(100vw - 2rem);background:#fff;' +
    'border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.25);z-index:2147483647;display:none;overflow:hidden;' +
    'flex-direction:column}' +
    '#oa-agent-bubble-window.oa-agent-open{display:flex}' +
    '#oa-agent-bubble-window .oa-agent-head{display:flex;align-items:center;justify-content:space-between;' +
    'padding:8px 12px;background:' + color + ';color:#fff;font:600 14px system-ui,"Microsoft YaHei",sans-serif}' +
    '#oa-agent-bubble-window .oa-agent-head button{background:transparent;border:0;color:#fff;cursor:pointer;' +
    'font-size:16px;margin-left:8px;padding:0 4px}' +
    '#oa-agent-bubble-window .oa-agent-head button:disabled{opacity:.45;cursor:default}' +
    '#oa-agent-bubble-window iframe{flex:1;width:100%;border:0}' +
    '@media (max-width:640px){#oa-agent-bubble-window{left:0;top:0;right:0;bottom:0;' +
    '-webkit-transform:none;transform:none;width:100vw;height:100vh;max-height:none;max-width:none;border-radius:0}}'

  function el(tag, attrs, text) {
    var node = document.createElement(tag)
    for (var k in attrs) if (attrs.hasOwnProperty(k)) node.setAttribute(k, attrs[k])
    if (text) node.appendChild(document.createTextNode(text))
    return node
  }

  /** 兼容不支持 addEventListener options 对象的老浏览器 */
  function on(target, type, fn, opts) {
    if (!target.addEventListener) return
    try {
      target.addEventListener(type, fn, opts || false)
    } catch (e) {
      target.addEventListener(type, fn, false)
    }
  }

  function off(target, type, fn) {
    if (target.removeEventListener) target.removeEventListener(type, fn, false)
  }

  function launchUrl() {
    return cfg.hostUrl + (cfg.hostUrl.indexOf('?') >= 0 ? '&' : '?') + '_t=' + new Date().getTime()
  }

  function mount() {
    var style = el('style', { type: 'text/css' })
    if (style.styleSheet) style.styleSheet.cssText = css
    else style.appendChild(document.createTextNode(css))
    document.getElementsByTagName('head')[0].appendChild(style)

    var button = el('button', { id: 'oa-agent-bubble-button', type: 'button', title: title, 'aria-label': title })
    button.appendChild(
      el('img', { src: avatarUrl, alt: '', width: String(BTN_SIZE), height: String(BTN_SIZE), draggable: 'false' })
    )
    var confirmDot = el('span', { 'class': 'oa-agent-confirm-dot', 'aria-hidden': 'true' }, '!')
    button.appendChild(confirmDot)
    var taskDot = el('span', { 'class': 'oa-agent-task-dot', 'aria-hidden': 'true' }, '!')
    button.appendChild(taskDot)
    var win = el('div', { id: 'oa-agent-bubble-window', role: 'dialog', 'aria-label': title })
    var head = el('div', { 'class': 'oa-agent-head' })
    var actions = el('span', {})
    var reload = el('button', { type: 'button', title: '重新进入' }, '\u21BB')
    var close = el('button', { type: 'button', title: '关闭' }, '\u00D7')
    var frame = null
    var reloading = false
    var cooldownTimer = null
    var pendingConfirmCount = 0
    var pendingTaskDone = 0
    var pendingTaskFailed = 0

    function hasClass(node, name) {
      var cur = ' ' + (node.className || '') + ' '
      return cur.indexOf(' ' + name + ' ') >= 0
    }
    function addClass(node, name) {
      if (!hasClass(node, name)) node.className = (node.className ? node.className + ' ' : '') + name
    }
    function removeClass(node, name) {
      var parts = (node.className || '').split(/\s+/)
      var out = []
      for (var i = 0; i < parts.length; i++) {
        if (parts[i] && parts[i] !== name) out.push(parts[i])
      }
      node.className = out.join(' ')
    }

    /** 聊天窗关闭时按双通道待办更新悬浮钮角标与 title */
    function syncReminders() {
      var open = hasClass(win, 'oa-agent-open')
      if (pendingConfirmCount > 0 && !open) {
        addClass(button, 'oa-agent-confirm-pending')
        confirmDot.textContent = pendingConfirmCount > 9 ? '9+' : String(pendingConfirmCount)
      } else {
        removeClass(button, 'oa-agent-confirm-pending')
      }
      var taskTotal = pendingTaskDone + pendingTaskFailed
      if (taskTotal > 0 && !open) {
        addClass(button, 'oa-agent-task-pending')
        if (pendingTaskFailed > 0) addClass(button, 'oa-agent-task-has-failed')
        else removeClass(button, 'oa-agent-task-has-failed')
        taskDot.textContent = taskTotal > 9 ? '9+' : String(taskTotal)
      } else {
        removeClass(button, 'oa-agent-task-pending')
        removeClass(button, 'oa-agent-task-has-failed')
      }
      var bits = []
      if (!open && pendingConfirmCount > 0) bits.push(pendingConfirmCount + ' 项待确认')
      if (!open && taskTotal > 0) {
        if (pendingTaskFailed > 0) bits.push(pendingTaskFailed + ' 项失败')
        if (pendingTaskDone > 0) bits.push(pendingTaskDone + ' 项已完成')
      }
      button.title = bits.length ? title + '（' + bits.join('，') + '）' : title
      button.setAttribute('aria-label', button.title)
    }

    head.appendChild(el('span', {}, title))
    actions.appendChild(reload)
    actions.appendChild(close)
    head.appendChild(actions)
    win.appendChild(head)

    function setReloadBusy(busy) {
      reloading = !!busy
      reload.disabled = !!busy
      reload.title = busy ? '正在重新进入…' : '重新进入'
    }

    function endReloadSoon() {
      if (cooldownTimer) window.clearTimeout(cooldownTimer)
      cooldownTimer = window.setTimeout(function () {
        setReloadBusy(false)
        cooldownTimer = null
      }, RELAUNCH_COOLDOWN_MS)
    }

    function open() {
      if (!frame) {
        frame = el('iframe', { title: title, src: launchUrl() })
        win.appendChild(frame)
      }
      win.className = 'oa-agent-open'
      // 打开聊天窗时清零任务 pulse 计数，避免关窗后误复活角标；确认待办由 iframe 再推送
      pendingTaskDone = 0
      pendingTaskFailed = 0
      syncReminders()
    }
    function hide() {
      win.className = ''
      syncReminders()
    }

    function relaunch() {
      if (reloading) return
      setReloadBusy(true)
      if (!frame) {
        open()
        endReloadSoon()
        return
      }
      var done = false
      function finish() {
        if (done) return
        done = true
        if (frame) {
          if (frame.removeEventListener) frame.removeEventListener('load', finish)
          else frame.onload = null
        }
        endReloadSoon()
      }
      if (frame.addEventListener) frame.addEventListener('load', finish)
      else frame.onload = finish
      // 超时也解锁，避免宿主页卡住时按钮永久禁用
      window.setTimeout(finish, Math.max(RELAUNCH_COOLDOWN_MS, 8000))
      frame.src = launchUrl()
    }

    close.onclick = hide
    reload.onclick = relaunch

    /** 拆掉 iframe，下次打开会重新走 hostUrl 换码（会话失效后「回 OA」用） */
    function disposeFrame() {
      if (cooldownTimer) {
        window.clearTimeout(cooldownTimer)
        cooldownTimer = null
      }
      setReloadBusy(false)
      if (!frame) return
      try {
        if (frame.parentNode) frame.parentNode.removeChild(frame)
      } catch (e) { /* ignore */ }
      frame = null
    }

    /**
     * 对话壳 postMessage（见 README §6.4 / oa-relay.ts）：
     * - relaunch：先 ack 再刷新 iframe（重新进入）
     * - back-to-oa：销毁会话 iframe 并关闭挂件（回 OA）
     */
    on(window, 'message', function (ev) {
      var data = ev.data
      if (!data || typeof data !== 'object') return
      // 待确认提醒：允许在 iframe 仍存在时更新；销毁后保留最后一次 count
      if (data.type === 'oa-agent-chat:confirm-reminder') {
        if (frame && ev.source && ev.source !== frame.contentWindow) return
        var n = parseInt(data.count, 10)
        if (isNaN(n) || n < 0) n = data.pending ? 1 : 0
        pendingConfirmCount = n
        syncReminders()
        return
      }
      if (data.type === 'oa-agent-chat:task-reminder') {
        if (frame && ev.source && ev.source !== frame.contentWindow) return
        var d = parseInt(data.doneCount, 10)
        var f = parseInt(data.failedCount, 10)
        if (isNaN(d) || d < 0) d = 0
        if (isNaN(f) || f < 0) f = 0
        if (!d && !f && data.pending) d = 1
        pendingTaskDone = d
        pendingTaskFailed = f
        syncReminders()
        return
      }
      if (!frame || ev.source !== frame.contentWindow) return
      var type = data.type
      if (type === 'oa-agent-chat:relaunch') {
        try {
          if (ev.source && ev.source.postMessage) {
            ev.source.postMessage({ type: 'oa-agent-chat:relaunch-ack' }, ev.origin || '*')
          }
        } catch (e) { /* 跨域/已卸载忽略 */ }
        relaunch()
        return
      }
      if (type === 'oa-agent-chat:back-to-oa') {
        disposeFrame()
        hide()
      }
    }, false)

    function clamp(v, min, max) {
      return Math.max(min, Math.min(max, v))
    }

    function viewport() {
      return {
        w: window.innerWidth || document.documentElement.clientWidth || 0,
        h: window.innerHeight || document.documentElement.clientHeight || 0
      }
    }

    /** 仅移动悬浮钮；对话窗固定居中，不跟随 */
    function applyBubblePosition(left, top) {
      var vp = viewport()
      left = clamp(left, 0, Math.max(0, vp.w - BTN_SIZE))
      top = clamp(top, 0, Math.max(0, vp.h - BTN_SIZE))
      button.style.left = left + 'px'
      button.style.top = top + 'px'
      button.style.right = 'auto'
      button.style.bottom = 'auto'
      return { left: left, top: top }
    }

    function savePosition(pos) {
      try {
        if (window.localStorage) {
          window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(pos))
        }
      } catch (e) { /* 隐私模式等忽略 */ }
    }

    function loadSavedPosition() {
      try {
        if (!window.localStorage) return null
        var raw = window.localStorage.getItem(POS_STORAGE_KEY)
        if (!raw) return null
        var pos = JSON.parse(raw)
        if (pos && typeof pos.left === 'number' && typeof pos.top === 'number') return pos
      } catch (e) { /* ignore */ }
      return null
    }

    function defaultPosition() {
      var vp = viewport()
      var rightPx = parseFloat(right) || 24
      var bottomPx = parseFloat(bottom) || 24
      // rem 按 16px 粗估；数值配置（如 1.5rem / 24）均可落到可用坐标
      if (String(right).indexOf('rem') >= 0) rightPx = rightPx * 16
      if (String(bottom).indexOf('rem') >= 0) bottomPx = bottomPx * 16
      return {
        left: Math.max(0, vp.w - BTN_SIZE - rightPx),
        top: Math.max(0, vp.h - BTN_SIZE - bottomPx)
      }
    }

    function restorePosition() {
      var pos = loadSavedPosition() || defaultPosition()
      applyBubblePosition(pos.left, pos.top)
    }

    var dragState = null
    var suppressClick = false
    var lastTouchAt = 0
    var captureLayer = null
    var supportsPointer = typeof window.PointerEvent !== 'undefined' && !!button.setPointerCapture
    var raf =
      window.requestAnimationFrame ||
      function (cb) {
        return window.setTimeout(cb, 16)
      }
    var caf =
      window.cancelAnimationFrame ||
      function (id) {
        window.clearTimeout(id)
      }

    function pointFromEvent(e) {
      if (e.touches && e.touches.length) {
        return { x: e.touches[0].clientX, y: e.touches[0].clientY }
      }
      if (e.changedTouches && e.changedTouches.length) {
        return { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY }
      }
      return { x: e.clientX, y: e.clientY }
    }

    /** 拖动时盖一层透明罩，避免滑过 iframe/其它控件丢 mouseup 导致粘鼠标 */
    function showCaptureLayer() {
      if (captureLayer || supportsPointer) return
      captureLayer = el('div', { id: 'oa-agent-drag-capture' })
      captureLayer.style.cssText =
        'position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;' +
        'cursor:grabbing;background:transparent;touch-action:none;'
      document.body.appendChild(captureLayer)
      on(captureLayer, 'mousemove', onDragMove, false)
      on(captureLayer, 'mouseup', onDragEnd, false)
      on(captureLayer, 'touchmove', onDragMove, { passive: false })
      on(captureLayer, 'touchend', onDragEnd, false)
      on(captureLayer, 'touchcancel', onDragEnd, false)
    }

    function hideCaptureLayer() {
      if (!captureLayer) return
      off(captureLayer, 'mousemove', onDragMove)
      off(captureLayer, 'mouseup', onDragEnd)
      off(captureLayer, 'touchmove', onDragMove)
      off(captureLayer, 'touchend', onDragEnd)
      off(captureLayer, 'touchcancel', onDragEnd)
      try {
        if (captureLayer.parentNode) captureLayer.parentNode.removeChild(captureLayer)
      } catch (err) { /* ignore */ }
      captureLayer = null
    }

    function flushDragPosition() {
      if (!dragState) return
      dragState.raf = 0
      applyBubblePosition(dragState.pendingLeft, dragState.pendingTop)
    }

    function onDragMove(e) {
      if (!dragState) return
      if (
        supportsPointer &&
        dragState.pointerId != null &&
        e.pointerId != null &&
        e.pointerId !== dragState.pointerId
      ) {
        return
      }
      var pt = pointFromEvent(e)
      if (pt.x == null || pt.y == null) return
      var dx = pt.x - dragState.startX
      var dy = pt.y - dragState.startY
      if (!dragState.moved && (dx * dx + dy * dy) >= DRAG_THRESHOLD * DRAG_THRESHOLD) {
        dragState.moved = true
        addClass(button, 'oa-agent-dragging')
      }
      if (!dragState.moved) return
      if (e.cancelable && e.preventDefault) e.preventDefault()
      if (e.stopPropagation) e.stopPropagation()
      dragState.pendingLeft = dragState.originLeft + dx
      dragState.pendingTop = dragState.originTop + dy
      if (!dragState.raf) dragState.raf = raf(flushDragPosition)
    }

    function detachDragListeners() {
      off(document, 'mousemove', onDragMove)
      off(document, 'mouseup', onDragEnd)
      off(document, 'touchmove', onDragMove)
      off(document, 'touchend', onDragEnd)
      off(document, 'touchcancel', onDragEnd)
      off(button, 'pointermove', onDragMove)
      off(button, 'pointerup', onDragEnd)
      off(button, 'pointercancel', onDragEnd)
      off(button, 'lostpointercapture', onDragEnd)
      off(window, 'blur', onDragEnd)
      hideCaptureLayer()
    }

    function onDragEnd(e) {
      if (!dragState) return
      var state = dragState
      if (
        supportsPointer &&
        state.pointerId != null &&
        e &&
        e.pointerId != null &&
        e.pointerId !== state.pointerId &&
        e.type !== 'blur' &&
        e.type !== 'lostpointercapture'
      ) {
        return
      }
      if (state.raf) {
        caf(state.raf)
        state.raf = 0
      }
      if (state.moved) {
        suppressClick = true
        flushDragPosition()
        var rect = button.getBoundingClientRect()
        savePosition(applyBubblePosition(rect.left, rect.top))
        if (e && e.cancelable && e.preventDefault) e.preventDefault()
      }
      if (supportsPointer && state.pointerId != null && button.releasePointerCapture) {
        try {
          button.releasePointerCapture(state.pointerId)
        } catch (err) { /* 已释放忽略 */ }
      }
      removeClass(button, 'oa-agent-dragging')
      syncReminders()
      dragState = null
      detachDragListeners()
    }

    function onDragStart(e) {
      var type = e.type || ''
      if (type === 'touchstart' || type === 'pointerdown' && e.pointerType === 'touch') {
        lastTouchAt = new Date().getTime()
      }
      // 触摸后的幽灵 mouse/pointer 忽略；仅响应主键
      if (type === 'mousedown' || (type === 'pointerdown' && e.pointerType === 'mouse')) {
        if (new Date().getTime() - lastTouchAt < 500) return
        if (e.button != null && e.button !== 0) return
      }
      if (dragState) onDragEnd()
      var rect = button.getBoundingClientRect()
      var pt = pointFromEvent(e)
      dragState = {
        startX: pt.x,
        startY: pt.y,
        originLeft: rect.left,
        originTop: rect.top,
        pendingLeft: rect.left,
        pendingTop: rect.top,
        moved: false,
        raf: 0,
        pointerId: e.pointerId != null ? e.pointerId : null
      }
      if (supportsPointer && e.pointerId != null) {
        try {
          button.setPointerCapture(e.pointerId)
        } catch (err) { /* ignore */ }
        on(button, 'pointermove', onDragMove, false)
        on(button, 'pointerup', onDragEnd, false)
        on(button, 'pointercancel', onDragEnd, false)
        on(button, 'lostpointercapture', onDragEnd, false)
      } else {
        on(document, 'mousemove', onDragMove, false)
        on(document, 'mouseup', onDragEnd, false)
        on(document, 'touchmove', onDragMove, { passive: false })
        on(document, 'touchend', onDragEnd, false)
        on(document, 'touchcancel', onDragEnd, false)
        // 按下即罩住页面，避免尚未越过阈值就滑进 iframe 丢事件
        showCaptureLayer()
      }
      on(window, 'blur', onDragEnd, false)
    }

    button.onclick = function (e) {
      if (suppressClick) {
        suppressClick = false
        if (e && e.preventDefault) e.preventDefault()
        return
      }
      if (win.className === 'oa-agent-open') hide()
      else open()
    }

    if (supportsPointer) {
      on(button, 'pointerdown', onDragStart, false)
    } else {
      on(button, 'mousedown', onDragStart, false)
      on(button, 'touchstart', onDragStart, { passive: false })
      if (!button.addEventListener) button.onmousedown = onDragStart
    }

    on(window, 'resize', function () {
      var rect = button.getBoundingClientRect()
      applyBubblePosition(rect.left, rect.top)
    }, false)

    document.body.appendChild(win)
    document.body.appendChild(button)
    restorePosition()
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount)
  else mount()
})()
