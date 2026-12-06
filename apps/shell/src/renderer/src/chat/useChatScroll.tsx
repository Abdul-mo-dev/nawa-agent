import { JumpToLatest as SharedJumpToLatest } from '@nawa/ui'
import { useI18n } from '../locale'

export { useChatScroll } from '@nawa/ui'

export function JumpToLatest({ onClick }: { onClick(): void }) {
  const { lang } = useI18n()
  return <SharedJumpToLatest lang={lang} onClick={onClick} />
}
