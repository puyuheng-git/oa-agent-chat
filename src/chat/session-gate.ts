let tail: Promise<void> = Promise.resolve()

/**
 * 串行化会改服务端「聚焦线程」的操作（若仍需排队）。
 * Phase 1 后发消息/上传已显式带 thread_id，主路径不再依赖本闸门；保留供测试与个别 UX 调用。
 */
export function withSessionGate<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn)
  tail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}
