let tail: Promise<void> = Promise.resolve()

/** 串行化会改服务端 session.thread_id 的操作，以及「钉线程 + 发起 attachments / messages/stream fetch」临界区。 */
export function withSessionGate<T>(fn: () => Promise<T>): Promise<T> {
  const run = tail.then(fn, fn)
  tail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}
