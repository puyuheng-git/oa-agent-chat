import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import type { AgentTask } from '../types'
import { LiveAgentAdapter, MockAgentAdapter, mapProgressTodos, mapRunStatus } from './adapter'

describe('mapRunStatus', () => {
  it('maps orchestrator waiting_input to waiting_input', () => {
    expect(mapRunStatus('waiting_input')).toBe('waiting_input')
  })

  it('maps waiting_approval and intervention', () => {
    expect(mapRunStatus('waiting_approval')).toBe('waiting_approval')
    expect(mapRunStatus('intervention')).toBe('waiting_approval')
  })
})

describe('LiveAgentAdapter.applyProgress', () => {
  it('applyProgress 更新步骤与工具并忽略旧 seq', () => {
    const tasks: AgentTask[] = []
    const live = new LiveAgentAdapter({
      onTask: (t) => {
        if (t) tasks.push(t)
      },
    })
    live.startFromUserMessage('查合同')
    const progress = {
      run_id: 'r1',
      seq: 2,
      phase: 'calling_tools',
      current_label: '正在调用MCP：q',
      progress: 45,
      updated_at: '',
      steps: [
        { id: 'understand', title: '理解需求', status: 'completed' },
        { id: 'call_tool', title: '调用工具', status: 'running' },
        { id: 'respond', title: '生成回复', status: 'pending' },
        { id: 'remember', title: '收尾记忆', status: 'pending' },
      ],
      activities: [{ id: 'a1', kind: 'mcp', name: 'q', status: 'running', summary: '查询中' }],
    }
    live.applyProgress(progress)
    const t = tasks.at(-1)!
    expect(t.currentLabel).toContain('MCP')
    expect(t.tools[0].kind).toBe('mcp')
    expect(t.progress).toBe(45)
    expect(t.steps).toHaveLength(4)
    live.applyProgress({ ...progress, seq: 1, current_label: '旧' })
    expect(tasks.at(-1)!.currentLabel).toContain('MCP')
  })

  it('applyProgress 映射 todos', () => {
    const tasks: AgentTask[] = []
    const live = new LiveAgentAdapter({
      onTask: (t) => {
        if (t) tasks.push(t)
      },
    })
    live.startFromUserMessage('多步')
    live.applyProgress({
      run_id: 'r-todo',
      seq: 2,
      phase: 'calling_tools',
      current_label: '执行中',
      progress: 40,
      updated_at: '',
      steps: [],
      activities: [],
      todos: [
        { id: 't1', title: '查列表', status: 'done' },
        { id: 't2', title: '导出', status: 'in_progress', evidence: 'builtin.export' },
        { id: '', title: '坏数据', status: 'pending' },
      ],
    })
    const t = tasks.at(-1)!
    expect(t.todos).toHaveLength(2)
    expect(t.todos[0].status).toBe('done')
    expect(t.todos[1].evidence).toBe('builtin.export')
  })

  it('mapProgressTodos 归一化非法 status', () => {
    expect(mapProgressTodos([{ id: 'a', title: 'x', status: 'weird' }])[0].status).toBe('pending')
    expect(mapProgressTodos(undefined)).toEqual([])
  })

  it('progress activities kind=subagent 映射为子 Agent', () => {
    const tasks: AgentTask[] = []
    const live = new LiveAgentAdapter({
      onTask: (t) => {
        if (t) tasks.push(t)
      },
    })
    live.startFromUserMessage('附带当前页')
    live.applyProgress({
      run_id: 'r-sa',
      seq: 3,
      phase: 'calling_tools',
      current_label: '子 Agent（页面理解）工作中…',
      progress: 40,
      updated_at: '',
      steps: [],
      activities: [
        {
          id: 'subagent:sa_1',
          kind: 'subagent',
          name: 'page',
          status: 'running',
          summary: '子 Agent（页面理解）工作中…',
        },
      ],
    })
    const t = tasks.at(-1)!
    expect(t.currentLabel).toContain('子 Agent')
    expect(t.tools[0].kind).toBe('subagent')
    expect(t.tools[0].name).toBe('page')
  })

  it('残缺 progress（无 steps/activities）不抛错且更新 label', () => {
    const tasks: AgentTask[] = []
    const live = new LiveAgentAdapter({
      onTask: (t) => {
        if (t) tasks.push(t)
      },
    })
    live.startFromUserMessage('排队')
    const beforeSteps = tasks.at(-1)!.steps.length
    // 对齐后端 enqueue / worker 起步事件：仅 phase + progress + current_label
    live.applyProgress({
      phase: 'queued',
      progress: 5,
      current_label: '任务排队中…',
    } as any)
    const t = tasks.at(-1)!
    expect(t.currentLabel).toBe('任务排队中…')
    expect(t.status).toBe('queued')
    expect(t.progress).toBe(5)
    expect(t.steps).toHaveLength(beforeSteps)
    live.applyProgress({
      phase: 'running',
      progress: 15,
      current_label: '开始处理…',
    } as any)
    expect(tasks.at(-1)!.currentLabel).toBe('开始处理…')
    expect(tasks.at(-1)!.status).toBe('running')
  })

  it('新轮次 start 后低 seq 的 applyProgress 仍会更新', () => {
    const tasks: AgentTask[] = []
    const live = new LiveAgentAdapter({
      onTask: (t) => {
        if (t) tasks.push(t)
      },
    })
    const base = {
      run_id: 'r1',
      phase: 'running',
      progress: 80,
      updated_at: '',
      steps: [] as { id: string; title: string; status: string }[],
      activities: [] as { id: string; kind: string; name: string; status: string }[],
    }
    live.startFromUserMessage('第一轮')
    live.applyProgress({ ...base, seq: 5, current_label: '第一轮尾声' })
    live.startFromUserMessage('第二轮')
    live.applyProgress({
      ...base,
      run_id: 'r2',
      seq: 1,
      current_label: '第二轮开始',
    })
    expect(tasks.at(-1)!.currentLabel).toBe('第二轮开始')
  })
})

describe('MockAgentAdapter.syncLiveStatus elapsedMs', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('结束后保留已走时长，不因重建任务变成 0ms', () => {
    const tasks: { elapsedMs: number; status: string }[] = []
    const adapter = new MockAgentAdapter({
      onTask: (t) => {
        if (t) tasks.push({ elapsedMs: t.elapsedMs, status: t.status })
      },
    })
    adapter.syncLiveStatus('running', '问时间')
    vi.advanceTimersByTime(1200)
    adapter.syncLiveStatus('completed')
    const last = tasks[tasks.length - 1]
    expect(last.status).toBe('completed')
    expect(last.elapsedMs).toBeGreaterThanOrEqual(1000)
    adapter.dispose()
  })
})
