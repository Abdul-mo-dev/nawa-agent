import type { DirectoryActionsApi } from './directory-actions-api'

/** A single typed client mapping for IPC and trusted backend callers. */
export function createDirectoryActionsClient(invoke: (action: string, ...args: unknown[]) => Promise<any>): DirectoryActionsApi {
  return {
    myAgentTools: (run, action, payload) => invoke('myAgentTools', run, action, payload),
    analytics: (run, action, payload) => invoke('analytics', run, action, payload),
    searchContents: (run, query, paths) => invoke('searchContents', run, query, paths),
    readFile: (run, path, offset, maxChars) => invoke('readFile', run, path, offset, maxChars),
    validateEvidence: run => invoke('validateEvidence', run),
    restoreEvidence: (run, requests) => invoke('restoreEvidence', run, requests),
    checkCitation: (path, sourceHash) => invoke('checkCitation', path, sourceHash),
    validateFile: (run, path) => invoke('validateFile', run, path),
    inspect: (run, path) => invoke('inspect', run, path),
    query: (run, id, call) => invoke('query', run, id, call),
    closeInspection: (run, id) => invoke('closeInspection', run, id),
    verifyInspections: (run, text) => invoke('verifyInspections', run, text),
    verify: (id, text) => invoke('verify', id, text),
    begin: scope => invoke('begin', scope), propose: (run, request) => invoke('propose', run, request),
    prepare: (id, context) => invoke('prepare', id, context),
    pollWorkflow: id => invoke('pollWorkflow', id), respondWorkflow: (id, reply) => invoke('respondWorkflow', id, reply), execute: (id, call) => invoke('execute', id, call),
    preview: id => invoke('preview', id), commit: (id, confirmation) => invoke('commit', id, confirmation),
    discard: id => invoke('discard', id), cancel: run => invoke('cancel', run),
    copyPaths: (paths, target) => invoke('copyPaths', paths, target),
  }
}
