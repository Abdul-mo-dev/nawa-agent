import { useEffect, useMemo, useState } from 'react'
import {
  applyChatModel,
  modelCapabilityIdentity,
  modelSupportsVision,
  canReuseModelCapabilityTest,
  type AiGeneralAgentReadiness,
  type AiGeneralAgentTest,
  type AiSettings,
} from '@nawa/ai-provider/browser'
import { useSidebarText } from './explorer/sidebar-i18n'

export function ModelReadiness({
  settings,
  savedSettings,
  profileId,
  test,
}: {
  settings: AiSettings
  savedSettings?: AiSettings
  profileId: string
  test?: AiGeneralAgentTest | undefined
}) {
  const { s } = useSidebarText()
  const [view, setView] = useState<AiGeneralAgentReadiness>()
  const [failed, setFailed] = useState(false)
  const candidate = useMemo(
    () =>
      applyChatModel(
        {
          ...settings,
          chatModels: settings.chatModels?.map((model) =>
            model.id === profileId && test
              ? {
                  ...model,
                  config: {
                    ...model.config,
                    policy: { ...model.config.policy, generalAgentTest: test },
                  },
                }
              : model,
          ),
        },
        profileId,
      ),
    [settings, profileId, test],
  )
  const config = candidate.providers[candidate.provider]
  const saved = test ?? config.policy?.generalAgentTest
  const identity = modelCapabilityIdentity(candidate.provider, config)
  useEffect(() => {
    let current = true
    setView(undefined)
    setFailed(false)
    // Only inspect local evidence. Typing in settings never starts a model request.
    const timer = setTimeout(() => {
      void window.aiOffice.getGeneralAgentReadiness(candidate).then(
        (value) => {
          if (current) setView(value)
        },
        () => {
          if (current) setFailed(true)
        },
      )
    }, 150)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [candidate])
  const status = saved && saved.identity !== identity ? 'stale' : view?.status
  const text =
    status === 'passed'
      ? 'General Agent: tool round trip passed.'
      : status === 'failed'
        ? 'General Agent: tool round trip did not pass.'
        : status === 'error'
          ? 'General Agent: the test could not complete.'
          : status === 'unsupported'
            ? 'General Agent needs an API model; this CLI connection is unavailable for Pi.'
            : status === 'stale'
              ? 'General Agent: the saved test is out of date — retest.'
              : status === 'untested'
                ? 'General Agent: not tested.'
                : failed
                  ? 'The saved General Agent test could not be checked.'
                  : 'Checking the saved test…'
  const reasons: Record<NonNullable<AiGeneralAgentTest['reason']>, string> = {
    configuration: 'Check this model connection and reasoning settings.',
    'tool-call': 'The model did not return the requested valid tool call.',
    'tool-result': 'The model did not complete the tool-result round trip.',
    'request-failed':
      'The request failed. Check the connection, server logs and model configuration, then retry.',
    timeout: 'The test timed out. This does not mean the model lacks tool support.',
    cancelled: 'The test was stopped.',
    unsupported: 'General Agent needs an API model; this CLI connection is unavailable for Pi.',
  }
  const observed = view?.test ?? saved
  const providerTest = config.policy?.tested
  const currentTest =
    providerTest?.identity === identity && canReuseModelCapabilityTest(config)
      ? providerTest
      : undefined
  const savedProfile = savedSettings?.chatModels?.find((profile) => profile.id === profileId)
  const pendingVision =
    savedSettings &&
    modelSupportsVision(candidate) &&
    (!savedProfile ||
      !modelSupportsVision(applyChatModel(savedSettings, profileId)) ||
      savedProfile.config.policy?.tested?.at !== currentTest?.at ||
      modelCapabilityIdentity(savedProfile.provider, savedProfile.config) !== identity)
  return (
    <div className="nawa-model-readiness" role="group" aria-label={s('Model readiness')}>
      <p>
        {s(
          providerTest?.identity === identity
            ? !canReuseModelCapabilityTest(config)
              ? providerTest.tools
                ? 'Workspace: the last test passed; retest after endpoint changes.'
                : 'Workspace: the last test failed; retest after endpoint changes.'
              : providerTest.tools
                ? 'Workspace: tool round trip passed.'
                : 'Workspace: tool round trip did not pass.'
            : providerTest
              ? 'Workspace: configuration changed — retest.'
              : 'Workspace: not tested.',
        )}
      </p>
      <p>
        {s(
          currentTest?.vision === true
            ? 'Image understanding passed.'
            : currentTest?.vision === false
              ? 'Image understanding was not verified.'
              : 'Image understanding has not been tested for this configuration.',
        )}
      </p>
      {pendingVision && (
        <p role="status">{s('Click Save to use this vision setting in new tasks.')}</p>
      )}
      <p role="status">{s(text)}</p>
      {observed && (
        <>
          <small>
            {s('Last tested')}:{' '}
            <time dateTime={new Date(observed.at).toISOString()}>
              {new Date(observed.at).toLocaleString()}
            </time>
          </small>
          {status !== 'stale' && observed.reason && <p>{s(reasons[observed.reason])}</p>}
          <small>
            {s(
              observed.connection === 'responded'
                ? 'The model responded during this test.'
                : 'A model response was not confirmed.',
            )}
          </small>
          <p>
            <small>
              {s(
                observed.runtime.kind === 'external'
                  ? 'The endpoint’s underlying model revision is unknown. Retest after changing its model or template.'
                  : 'This test used the managed local server configuration recorded at the time.',
              )}
            </small>
          </p>
        </>
      )}
    </div>
  )
}
