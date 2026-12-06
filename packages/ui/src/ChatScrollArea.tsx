import type { ReactNode } from 'react'
import type { Lang } from '@nawa/i18n'
import type { ChatScrollController } from './use-chat-scroll'
import { chatScrollLabels } from './strings-chat-scroll'
import { ChatPattern } from './ChatPattern'
import './chat-scroll.css'

export function JumpToLatest({ lang, onClick }: { lang: Lang; onClick(): void }) {
  return (
    <button type="button" className="nawa-jump-to-latest" onClick={onClick}>
      <svg
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        aria-hidden="true"
      >
        <path d="m4 6 4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {chatScrollLabels(lang).latest}
    </button>
  )
}

/** The editor retains its native message/result content; only scrolling is shared. */
export function ChatScrollArea({
  scroll,
  lang,
  empty = false,
  children,
}: {
  scroll: ChatScrollController
  lang: Lang
  empty?: boolean
  children: ReactNode
}) {
  return (
    <>
      <div
        className="ai-chat nawa-editor-chat-scroll"
        ref={scroll.viewportRef}
        onScroll={scroll.onScroll}
      >
        <div className="nawa-chat-scroll-content" ref={scroll.contentRef}>
          {children}
        </div>
        <ChatPattern empty={empty} />
      </div>
      {scroll.showJumpToLatest && (
        <div className="nawa-chat-scroll-control">
          <JumpToLatest lang={lang} onClick={scroll.jumpToLatest} />
        </div>
      )}
    </>
  )
}
