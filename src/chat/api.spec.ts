import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  assistantDisplayFields, cellText, clearMemory, clearTicket, deleteMemory, formatRelativeTime,
  type SubagentDelta, subagentThinkingText,
  getDevStatus, hasTicket, listMemory, mapThreadMessages, memoryKindLabel, normalizeReplyType, openDevSession, openSession, parseSse, plainText,
  pollSettings, refreshDelayMs, replyDataBlocks, sendMessage, sendMessageStream, splitModelContent,
  uploadAttachments,
  StreamAbortedError, takeLaunchCode, threadDisplayTitle, wantsDevLogin, welcomeExamples, getThreadMessages,
} from './api'
import { withSessionGate } from './session-gate'

describe('streaming', () => {
  it('parseSse 返回完整事件与未结束部分，忽略心跳注释', () => {
    const { events, rest } = parseSse(': ping\n\nevent: delta\ndata: {"text":"你"}\n\nevent: done\ndata: {"run')
    expect(events).toEqual([{ event: 'delta', data: { text: '你' } }])
    expect(rest).toBe('event: done\ndata: {"run')
  })

  it('sendMessageStream 逐段回调并返回 done 结果', async () => {
    const body = 'event: delta\ndata: {"text":"你好"}\n\nevent: delta\ndata: {"text":"！"}\n\n'
      + 'event: done\ndata: {"run_id":"r1","thread_id":"t","run_status":"succeeded","reply":{"type":"markdown","content":"你好！","data":null}}\n\n'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })))
    const pieces: string[] = []
    const r = await sendMessageStream('hi', (p) => pieces.push(p))
    expect(pieces.join('')).toBe('你好！')
    expect(r.reply.content).toBe('你好！')
  })

  it('sendMessageStream 回调 progress 且不因 progress 结束', async () => {
    const body =
      'event: progress\ndata: {"run_id":"r1","seq":1,"phase":"understanding","current_label":"正在理解需求…","progress":15,"steps":[],"activities":[],"updated_at":"2026-12-07T00:00:00Z"}\n\n' +
      'event: delta\ndata: {"text":"好"}\n\n' +
      'event: done\ndata: {"run_id":"r1","thread_id":"t","run_status":"succeeded","reply":{"type":"markdown","content":"好","data":null}}\n\n'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200 })))
    const labels: string[] = []
    const pieces: string[] = []
    const r = await sendMessageStream('hi', {
      onDelta: (p) => pieces.push(p),
      onProgress: (pr) => labels.push(pr.current_label),
    })
    expect(labels[0]).toContain('理解')
    expect(pieces.join('')).toBe('好')
    expect(r.run_id).toBe('r1')
  })

  it('sendMessageStream 回调 subagent_delta 且不因此结束', async () => {
    const body =
      'event: subagent_delta\ndata: {"subagent_id":"s1","type":"page","label":"页面理解","text":"<think>看表"}\n\n' +
      'event: delta\ndata: {"text":"好"}\n\n' +
      'event: done\ndata: {"run_id":"r1","thread_id":"t","run_status":"succeeded","reply":{"type":"markdown","content":"好","data":null}}\n\n'
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 200 })))
    const deltas: SubagentDelta[] = []
    const pieces: string[] = []
    const r = await sendMessageStream('hi', {
      onDelta: (p) => pieces.push(p),
      onSubagentDelta: (d) => deltas.push(d),
    })
    expect(deltas).toEqual([
      { subagent_id: 's1', type: 'page', label: '页面理解', text: '<think>看表' },
    ])
    expect(pieces.join('')).toBe('好')
    expect(r.run_id).toBe('r1')
  })

  it('subagentThinkingText 剥 think 标签，无标签则保留正文', () => {
    expect(subagentThinkingText('<think>看表')).toBe('看表')
    expect(subagentThinkingText('<think>看表</think>')).toBe('看表')
    expect(subagentThinkingText('直接说明')).toBe('直接说明')
    expect(subagentThinkingText('<think>先</think>后')).toBe('先\n\n后')
  })

  it('sendMessageStream 支持 AbortSignal 中止', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('Aborted', 'AbortError')
      }),
    )
    await expect(sendMessageStream('hi', () => {}, ctrl.signal)).rejects.toBeInstanceOf(StreamAbortedError)
  })

  it('prepareSession 在 fetch 之前执行，失败时不发请求', async () => {
    const fn = vi.fn()
    vi.stubGlobal('fetch', fn)
    await expect(
      sendMessageStream('hi', () => {}, undefined, undefined, async () => {
        throw new Error('switch failed')
      }),
    ).rejects.toThrow('switch failed')
    expect(fn).not.toHaveBeenCalled()
  })

  it('prepareSession 与 fetch 同闸，响应头到达后放行，不等待读完 SSE', async () => {
    const order: string[] = []
    let releaseRead: () => void = () => {}
    const blocked = new Promise<void>((resolve) => {
      releaseRead = resolve
    })
    const sse =
      'event: done\ndata: {"run_id":"r1","thread_id":"t","run_status":"succeeded","reply":{"type":"text","content":"ok","data":null}}\n\n'
    let sent = false
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        order.push('fetch')
        return {
          ok: true,
          body: {
            getReader: () => ({
              read: async () => {
                if (sent) return { done: true, value: undefined }
                order.push('read-wait')
                await blocked
                sent = true
                return { done: false, value: new TextEncoder().encode(sse) }
              },
            }),
          },
        }
      }),
    )
    const pending = sendMessageStream('hi', () => {}, undefined, undefined, async () => {
      order.push('prepare')
    })
    const follower = withSessionGate(async () => {
      order.push('next')
    })
    try {
      // next 出现时正文读取仍被挡住，说明闸门在响应头之后就放行
      await vi.waitFor(() => expect(order).toContain('next'))
      expect(order.indexOf('prepare')).toBeLessThan(order.indexOf('fetch'))
      expect(order.indexOf('fetch')).toBeLessThan(order.indexOf('next'))
    } finally {
      releaseRead()
      await pending
      await follower
    }
  })

  it('uploadAttachments 的 prepareSession 与上传同闸，响应返回前不放行', async () => {
    const order: string[] = []
    let release: (value: Response) => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            order.push('fetch')
            release = resolve
          }),
      ),
    )
    const file = new File(['png'], 'a.png', { type: 'image/png' })
    const pending = uploadAttachments([file], undefined, async () => {
      order.push('prepare')
    })
    const follower = withSessionGate(async () => {
      order.push('next')
    })
    try {
      await vi.waitFor(() => expect(order).toContain('fetch'))
      expect(order.indexOf('prepare')).toBeLessThan(order.indexOf('fetch'))
      expect(order).not.toContain('next')
    } finally {
      release(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      await pending
      await follower
    }
    expect(order).toEqual(['prepare', 'fetch', 'next'])
  })

  it('uploadAttachments 的 prepareSession 失败时不发请求', async () => {
    const fn = vi.fn()
    vi.stubGlobal('fetch', fn)
    const file = new File(['x'], 'a.png', { type: 'image/png' })
    await expect(
      uploadAttachments([file], undefined, async () => {
        throw new Error('switch failed')
      }),
    ).rejects.toThrow('switch failed')
    expect(fn).not.toHaveBeenCalled()
  })

  it('sendMessageStream 校验失败按普通错误抛出；error 事件也抛出', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: '发送太频繁' } }), { status: 429 })))
    await expect(sendMessageStream('hi', () => {})).rejects.toMatchObject({ status: 429, message: '发送太频繁' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('event: error\ndata: {"code":"X","message":"处理失败"}\n\n', { status: 200 })))
    await expect(sendMessageStream('hi', () => {})).rejects.toMatchObject({ message: '处理失败' })
    vi.stubGlobal('fetch', vi.fn(async () => new Response('event: delta\ndata: {"text":"半"}\n\n', { status: 200 })))
    await expect(sendMessageStream('hi', () => {})).rejects.toThrow('连接中断')
  })

  it('pollSettings 使用会话下发的值，缺省时用默认值', () => {
    expect(pollSettings({ poll_interval_seconds: 10, poll_max_minutes: 60 })).toEqual({ intervalMs: 10000, maxMs: 3600000 })
    expect(pollSettings({})).toEqual({ intervalMs: 5000, maxMs: 35 * 60 * 1000 })
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  clearTicket()
})

function mockFetch(responses: unknown[]) {
  const fn = vi.fn()
  for (const body of responses) fn.mockImplementationOnce(async () => new Response(JSON.stringify(body), { status: 200 }))
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('chat api', () => {
  it('读取 launch 参数后立即从地址栏移除', () => {
    const hist = { replaceState: vi.fn() } as unknown as History
    const code = takeLaunchCode({ href: 'https://agent.example.com/chat/?launch=abc123&x=1#/' } as Location, hist)
    expect(code).toBe('abc123')
    expect(hist.replaceState).toHaveBeenCalledWith(null, '', '/chat/?x=1#/')

    const hist2 = { replaceState: vi.fn() } as unknown as History
    expect(takeLaunchCode({ href: 'https://agent.example.com/chat/' } as Location, hist2)).toBe('')
    expect(hist2.replaceState).not.toHaveBeenCalled()
  })

  it('wantsDevLogin 仅识别 dev=1', () => {
    expect(wantsDevLogin({ search: '?dev=1' } as Location)).toBe(true)
    expect(wantsDevLogin({ search: '?dev=0' } as Location)).toBe(false)
    expect(wantsDevLogin({ search: '' } as Location)).toBe(false)
  })

  it('getDevStatus / openDevSession 走开发登录接口并写入 ticket', async () => {
    const fn = mockFetch([
      { enabled: true },
      { ticket: 't-dev', expires_in: 1800, display_name: '张三', thread_id: 'thr_d', oa: 'zhangsan' },
    ])
    clearTicket()
    const st = await getDevStatus()
    expect(st.enabled).toBe(true)
    expect(fn.mock.calls[0][0]).toBe('/v1/chat/dev/status')
    const s = await openDevSession('zhangsan', 'secret')
    expect(s.oa).toBe('zhangsan')
    expect(hasTicket()).toBe(true)
    const [url, init] = fn.mock.calls[1]
    expect(url).toBe('/v1/chat/dev/session')
    expect(JSON.parse(init.body)).toEqual({ oa: 'zhangsan', passphrase: 'secret' })
  })

  it('ticket 只在内存，消息请求带 Bearer 与 client_msg_id', async () => {
    const fn = mockFetch([
      { ticket: 't-1', expires_in: 1800, display_name: '张三', thread_id: 'thr_1' },
      { run_id: 'run_1', thread_id: 'thr_1', run_status: 'succeeded', reply: { type: 'text', content: 'ok', data: null } },
    ])
    expect(hasTicket()).toBe(false)
    await openSession('code-1')
    expect(hasTicket()).toBe(true)
    await sendMessage('查上周行程报销')
    const [url, init] = fn.mock.calls[1]
    expect(url).toBe('/v1/chat/messages')
    expect(init.headers.Authorization).toBe('Bearer t-1')
    const body = JSON.parse(init.body)
    expect(body.message).toBe('查上周行程报销')
    expect(body.client_msg_id).toMatch(/^[\w-]{8,64}$/)
    expect(JSON.stringify(body)).not.toContain('"oa"')
  })

  it('续期时间与纯文本处理', () => {
    expect(refreshDelayMs(1800)).toBe(1680_000)
    expect(refreshDelayMs(60)).toBe(30_000)
    expect(plainText('共有 **3** 张<script>alert(1)</script>')).toBe('共有 3 张alert(1)')
    expect(plainText('你好<p>世界</p>')).toBe('你好世界')
    expect(plainText('流式中未闭合<div')).toBe('流式中未闭合')
  })

  it('splitModelContent 分离思考过程与最终回答，并支持流式未闭合', () => {
    expect(splitModelContent('直接回答')).toEqual({
      thinking: '',
      answer: '直接回答',
      hasThinking: false,
      thinkingActive: false,
    })
    expect(splitModelContent('共有 **3** 条')).toEqual({
      thinking: '',
      answer: '共有 **3** 条',
      hasThinking: false,
      thinkingActive: false,
    })
    expect(splitModelContent('<think>先分析需求')).toEqual({
      thinking: '先分析需求',
      answer: '',
      hasThinking: true,
      thinkingActive: true,
    })
    expect(splitModelContent('<think>先分析</think>\n最终答复')).toEqual({
      thinking: '先分析',
      answer: '最终答复',
      hasThinking: true,
      thinkingActive: false,
    })
    expect(splitModelContent('前言<think>中段</think>后文')).toEqual({
      thinking: '中段',
      answer: '前言\n\n后文',
      hasThinking: true,
      thinkingActive: false,
    })
    // 流式尾部残缺标签不进入正文
    expect(splitModelContent('答案<thi').answer).toBe('答案')
    expect(assistantDisplayFields('<think>推理中</think>你好').text).toBe('你好')
    expect(assistantDisplayFields('<think>推理中</think>你好').thinking).toBe('推理中')
    expect(assistantDisplayFields('<think>推理中</think>你好').thinkingActive).toBe(false)
  })

  it('历史消息映射保留思考过程', () => {
    const mapped = mapThreadMessages([
      {
        message_id: 'a1',
        role: 'assistant',
        content: '<think>内部推理</think>对外答复',
        reply_type: 'text',
        data: null,
        created_at: '2026-01-01T00:00:00Z',
        run_id: null,
      },
    ])
    expect(mapped[0].text).toBe('对外答复')
    expect(mapped[0].thinking).toBe('内部推理')
  })

  it('欢迎页示例只取近三天新加的 Skill/Tool，并按 Skill 轮流取', () => {
    const now = Date.now()
    const recent = new Date(now - 24 * 3600_000).toISOString()
    const old = new Date(now - 10 * 24 * 3600_000).toISOString()
    const skills = [
      { name: 'a', display_name: 'A', description: '', examples: ['a1', 'a2'], created_at: recent },
      { name: 'b', display_name: 'B', description: '', examples: ['b1'], created_at: old },
      {
        name: 'c',
        display_name: 'C',
        description: '',
        examples: ['c1'],
        created_at: old,
        newest_tool_created_at: recent,
      },
    ]
    expect(welcomeExamples(skills, 3, now)).toEqual(['a1', 'c1', 'a2'])
    expect(welcomeExamples(skills.map((s) => ({ ...s, created_at: old, newest_tool_created_at: undefined })), 3, now)).toEqual([])
    expect(welcomeExamples([])).toEqual([])
    expect(cellText(null)).toBe('—')
    expect(cellText({ x: 1 })).toBe('{"x":1}')
    expect(cellText(0)).toBe('0')
  })

  it('线程标题与历史消息映射', () => {
    expect(threadDisplayTitle(null)).toBe('新会话')
    expect(threadDisplayTitle('  报销  ')).toBe('报销')
    const now = Date.parse('2026-01-02T12:00:00Z')
    expect(formatRelativeTime('2026-01-02T11:59:30Z', now)).toBe('刚刚')
    expect(formatRelativeTime('2026-01-02T11:00:00Z', now)).toBe('1 小时前')

    const mapped = mapThreadMessages([
      {
        message_id: 'm1',
        role: 'user',
        content: '你好',
        reply_type: null,
        data: null,
        created_at: '2026-01-01T00:00:00Z',
        run_id: null,
      },
      {
        message_id: 'm2',
        role: 'assistant',
        content: '**OK**',
        reply_type: 'markdown',
        data: null,
        created_at: '2026-01-01T00:00:01Z',
        run_id: 'run_1',
      },
    ])
    expect(mapped[0].text).toBe('你好')
    expect(mapped[1].text).toBe('**OK**')
    expect(mapped[1].runId).toBe('run_1')
    expect(mapped[1].reply?.type).toBe('markdown')
  })

  it('历史确认卡：截断的 reply_type 仍映射为 confirmation_pending', () => {
    expect(normalizeReplyType('confirmation_pe', { task_id: 't1' })).toBe('confirmation_pending')
    const mapped = mapThreadMessages([
      {
        message_id: 'c1',
        role: 'assistant',
        content: '请确认执行计划',
        reply_type: 'confirmation_pe',
        data: {
          task_id: 'task_1',
          token: 'tok',
          confirm_kind: 'agent_plan',
          plan_text: '请确认',
        },
        created_at: '2026-01-01T00:00:00Z',
        run_id: 'run_c',
      },
    ])
    expect(mapped[0].reply?.type).toBe('confirmation_pending')
    expect((mapped[0].reply?.data as { token?: string })?.token).toBe('tok')
  })

  it('replyDataBlocks 展平 bundle 中的表格', () => {
    const blocks = replyDataBlocks({
      kind: 'bundle',
      items: [
        {
          kind: 'table',
          tool: 'query_my_travel_expense_list',
          title: '行程报销查询',
          columns: [{ key: 'id', label: '单号' }],
          items: [{ id: 1 }],
          total: 1,
        },
      ],
    })
    expect(blocks).toHaveLength(1)
    expect(blocks[0].kind).toBe('table')
    expect(blocks[0].title).toBe('行程报销查询')
  })

  it('历史用户消息含附件时拆成独立附件消息', () => {
    const mapped = mapThreadMessages([
      {
        message_id: 'u1',
        role: 'user',
        content: '请看这个表',
        reply_type: null,
        data: {
          attachments: [{ file_id: 'f1', filename: 'a.csv', size_bytes: 12, media_kind: 'csv' }],
        },
        attachments: [{ file_id: 'f1', filename: 'a.csv', size_bytes: 12, media_kind: 'csv' }],
        created_at: '2026-01-01T00:00:00Z',
        run_id: 'run_x',
      },
    ])
    expect(mapped).toHaveLength(2)
    expect(mapped[0].attachments?.[0]).toMatchObject({ id: 'f1', name: 'a.csv', size: 12 })
    expect(mapped[0].text).toBe('')
    expect(mapped[1].text).toBe('请看这个表')
    expect(mapped[1].attachments).toBeUndefined()
  })

  it('历史用户消息含页面快照时剥离 JSON 并标记 pageAttached', () => {
    const wire =
      '帮我处理这条\n\n<!-- OA_PAGE_SNAPSHOT_V1 -->\n```json\n{"page":{"title":"我的工作"}}\n```\n<!-- /OA_PAGE_SNAPSHOT_V1 -->'
    const mapped = mapThreadMessages([
      {
        message_id: 'u_page',
        role: 'user',
        content: wire,
        reply_type: null,
        data: null,
        created_at: '2026-01-01T00:00:00Z',
        run_id: null,
      },
    ])
    expect(mapped).toHaveLength(1)
    expect(mapped[0].text).toBe('帮我处理这条')
    expect(mapped[0].pageAttached).toBe(true)
    expect(mapped[0].text.includes('OA_PAGE_SNAPSHOT')).toBe(false)
  })

  it('记忆 API 映射与 Bearer 鉴权', async () => {
    const fn = mockFetch([
      { ticket: 't-mem', expires_in: 1800, display_name: '李四', thread_id: 'thr_1' },
      {
        items: [
          {
            memory_id: 'mem_abc',
            kind: 'preference',
            text: '只关心九月报销',
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-02T00:00:00Z',
          },
        ],
        total: 1,
        page: 1,
        page_size: 100,
      },
      { ok: true },
      { ok: true, deleted: 2 },
    ])
    await openSession('launch-1')
    const listed = await listMemory(1, 50)
    expect(listed.items[0].memory_id).toBe('mem_abc')
    expect(listed.total).toBe(1)

    const [listUrl, listInit] = fn.mock.calls[1]
    expect(listUrl).toBe('/v1/chat/memory?page=1&page_size=50')
    expect(listInit.method).toBe('GET')
    expect(listInit.headers.Authorization).toBe('Bearer t-mem')

    await deleteMemory('mem_abc')
    const [delUrl, delInit] = fn.mock.calls[2]
    expect(delUrl).toBe('/v1/chat/memory/mem_abc')
    expect(delInit.method).toBe('DELETE')

    await clearMemory(true)
    const [, clearInit] = fn.mock.calls[3]
    expect(JSON.parse(clearInit.body)).toEqual({ confirm: true })

    expect(memoryKindLabel('preference')).toBe('偏好')
    expect(memoryKindLabel('constraint')).toBe('约束')
    expect(memoryKindLabel('unknown')).toBe('unknown')
  })
})

describe('getThreadMessages', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    clearTicket()
  })

  it('多页历史并行拉取后按页序拼回', async () => {
    const pages = new Map<string, { items: { message_id: string }[]; total: number }>()
    for (let page = 1; page <= 3; page += 1) {
      const items = Array.from({ length: page === 3 ? 20 : 100 }, (_, i) => ({
        message_id: `m${page}-${i}`,
      }))
      pages.set(`page=${page}`, { items, total: 220 })
    }
    let inflight = 0
    let maxInflight = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      inflight += 1
      maxInflight = Math.max(maxInflight, inflight)
      await new Promise((r) => setTimeout(r, 10))
      inflight -= 1
      const page = new URL(url, 'http://local').searchParams.get('page')
      return new Response(JSON.stringify(pages.get(`page=${page}`)), { status: 200 })
    }))
    const items = await getThreadMessages('thr_1')
    expect(items).toHaveLength(220)
    expect(items[0].message_id).toBe('m1-0')
    expect(items[200].message_id).toBe('m3-0')
    expect(maxInflight).toBeGreaterThan(1)
  })
})
