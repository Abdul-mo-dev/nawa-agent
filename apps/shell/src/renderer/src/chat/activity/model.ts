import type { ActivityStep, ChatActivity } from '../../../../shared/chat-activity'

export interface StepDetails {
  input?: string
  output?: string
}
export type LoadStepDetails = (id: string) => Promise<StepDetails>

/** Skipped work is retained in diagnostics but is not an executed timeline step. */
export function activitySteps(activity: ChatActivity) {
  const internal = new Set<ActivityStep['kind']>(['preparation', 'model', 'validation', 'storage'])
  return {
    visible: activity.steps.filter(
      (step) => step.status !== 'skipped' && (step.status === 'failed' || !internal.has(step.kind)),
    ),
    skipped: activity.steps.filter((step) => step.status === 'skipped'),
    diagnostic: activity.steps.filter(
      (step) => step.status !== 'skipped' && step.status !== 'failed' && internal.has(step.kind),
    ),
  }
}
