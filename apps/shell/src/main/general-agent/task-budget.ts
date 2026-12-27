/** Counters are created once per harness task and shared with its workers.
 * A verifier repair or a delegated run cannot reset the parent's limits. */
export function createTaskBudget(requests: number, tokens?: number) {
  const counter = (value: number) => {
    const count = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT))
    Atomics.store(count, 0, value)
    return count
  }
  return {
    requests: counter(requests),
    output: tokens === undefined ? undefined : counter(tokens),
    specialists: counter(3),
  }
}
