import { useEffect, useState } from 'react'
import type { TabSummary } from '../../shared/tabs-api'
import { Onboarding } from './Onboarding'
import { TabBar } from './TabBar'
import { ExplorerHome } from './explorer/ExplorerHome'
import { RuntimeSetupWelcome } from './local-models/RuntimeSetupPanel'

interface AppFrameProps {
  initialOnboardingSeen: boolean
}

export function AppFrame({ initialOnboardingSeen }: AppFrameProps) {
  const [active, setActive] = useState<TabSummary | undefined>()
  const [showOnboarding, setShowOnboarding] = useState(!initialOnboardingSeen)
  const homeActive = !active || active.kind === 'home'
  useEffect(() => {
    let alive = true
    const apply = (tabs: TabSummary[]) => {
      if (alive) setActive(tabs.find((tab) => tab.active))
    }
    void window.aiOfficeTabs.list().then(apply).catch(console.error)
    const off = window.aiOfficeTabs.onChanged(apply)
    return () => {
      alive = false
      off()
    }
  }, [])
  const finishOnboarding = async (): Promise<boolean> => {
    try {
      if (!(await window.aiOffice.setOnboardingSeen())) return false
      setShowOnboarding(false)
      return true
    } catch {
      return false
    }
  }
  return (
    <div className="app-frame">
      <TabBar />
      <div className="app-frame-content ex-frame-content">
        <ExplorerHome editorTab={homeActive ? undefined : active} />
      </div>
      {showOnboarding && homeActive && <Onboarding onDone={finishOnboarding} />}
      <RuntimeSetupWelcome visible={!showOnboarding && homeActive} />
    </div>
  )
}
