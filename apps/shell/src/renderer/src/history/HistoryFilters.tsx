import { useRef, useState } from 'react'
import { AnchoredMenu } from '@nawa/ui'
import { Icon } from '../explorer/Icons'
import { useI18n } from '../locale'
import { historyLabels } from '../i18n/strings-history'

export interface HistoryFilterGroup {
  id: 'mode' | 'status' | 'folder'
  label: string
  value: string
  options: Array<{ value: string; label: string; title?: string }>
  onChange: (value: string) => void
}

/** A single menu with one independent radio selection per filter category. */
export function HistoryFilters({
  groups,
  activeCount,
  onReset,
}: {
  groups: HistoryFilterGroup[]
  activeCount: number
  onReset: () => void
}) {
  const { lang } = useI18n()
  const labels = historyLabels(lang)
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const summary = groups
    .map(
      (group) =>
        `${group.label}: ${group.options.find((option) => option.value === group.value)?.label ?? group.value}`,
    )
    .join(' · ')
  return (
    <div className="nawa-history-filter-control">
      <button
        ref={trigger}
        type="button"
        className="nawa-history-icon nawa-history-filter-trigger"
        aria-label={labels.historyFilters}
        title={labels.historyFilters + ' · ' + summary}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          setOpen(true)
        }}
      >
        <Icon name="filter" size={17} />
        {activeCount > 0 && <span className="nawa-history-filter-count">{activeCount}</span>}
      </button>
      {open && (
        <AnchoredMenu
          anchor={trigger.current}
          label={labels.historyFilters}
          className="nawa-history-filter-menu"
          onClose={() => setOpen(false)}
        >
          {groups.map((group) => (
            <div
              key={group.id}
              role="group"
              aria-label={group.label}
              className="nawa-history-filter-group"
            >
              <div className="nawa-history-filter-label">{group.label}</div>
              {group.options.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={group.value === option.value}
                  data-filter-group={group.id}
                  data-filter-value={option.value}
                  title={option.title}
                  onClick={() => {
                    if (group.value !== option.value) group.onChange(option.value)
                  }}
                >
                  <span className="nawa-history-filter-check" aria-hidden="true">
                    {group.value === option.value && <Icon name="check" size={14} />}
                  </span>
                  <bdi>{option.label}</bdi>
                </button>
              ))}
            </div>
          ))}
          <button
            type="button"
            role="menuitem"
            className="nawa-history-filter-reset"
            onClick={() => {
              if (activeCount > 0) onReset()
            }}
          >
            <Icon name="refresh" size={14} />
            {labels.resetFilters}
          </button>
        </AnchoredMenu>
      )}
    </div>
  )
}
