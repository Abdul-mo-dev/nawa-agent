/**
 * Worker-thread entry: text extraction and directory walks run here so a slow
 * PDF or a stalled network folder never blocks the main process.
 */
import { parentPort } from 'node:worker_threads'
import { extractText } from './extract'
import { fingerprintSync, scanFiles, statOrNull, type ScannedFile } from './scan'

export type WorkerRequest =
  { id: number; type: 'extract'; path: string } | { id: number; type: 'scan'; root: string }

export type WorkerResponse =
  | {
      id: number
      type: 'extract'
      result: Awaited<ReturnType<typeof extractText>>
      source?: ScannedFile
    }
  | { id: number; type: 'scan'; files: ScannedFile[]; truncated?: boolean }

parentPort?.on('message', async (req: WorkerRequest) => {
  if (req.type === 'extract') {
    try {
      const sourceHash = fingerprintSync(req.path)
      const result = await extractText(req.path)
      const source = statOrNull(req.path)
      if (!source || fingerprintSync(req.path) !== sourceHash)
        throw new Error('Source changed during extraction; retry indexing.')
      parentPort?.postMessage({
        id: req.id,
        type: 'extract',
        result,
        source: { ...source, sourceHash },
      } satisfies WorkerResponse)
    } catch (error) {
      parentPort?.postMessage({
        id: req.id,
        type: 'extract',
        result: { kind: 'error', error: String(error) },
      } satisfies WorkerResponse)
    }
  } else {
    const { files, truncated } = scanFiles(req.root)
    parentPort?.postMessage({ id: req.id, type: 'scan', files, truncated } satisfies WorkerResponse)
  }
})
