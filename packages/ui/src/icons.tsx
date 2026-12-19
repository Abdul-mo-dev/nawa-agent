import { FluentIcon } from './fluent-icons'

export interface IconProps {
  size?: number
}

export function IconSend(props: IconProps) {
  return <FluentIcon name="Send" size={props.size ?? 16} />
}

/** Upward send arrow used by every chat composer. */
export function IconArrowUp(props: IconProps) {
  return <FluentIcon name="ArrowUp" size={props.size ?? 16} />
}

export function IconStop(props: IconProps) {
  return <FluentIcon name="Stop" size={props.size ?? 16} />
}

/** return/enter arrow (↵) for the icon-only send button */
export function IconEnter(props: IconProps) {
  return <FluentIcon name="ArrowEnterLeft" size={props.size ?? 16} />
}

/** pencil for the queued-message edit action */
export function IconPencil(props: IconProps) {
  return <FluentIcon name="Edit" size={props.size ?? 16} />
}

/** trash can for the queued-message remove action */
export function IconTrash(props: IconProps) {
  return <FluentIcon name="Delete" size={props.size ?? 16} />
}

export function IconCopy(props: IconProps) {
  return <FluentIcon name="Copy" size={props.size ?? 16} />
}

export function IconRefresh(props: IconProps) {
  return <FluentIcon name="ArrowSync" size={props.size ?? 16} />
}

export function IconBranch(props: IconProps) {
  return <FluentIcon name="BranchFork" size={props.size ?? 16} />
}

export function IconCheck(props: IconProps) {
  return <FluentIcon name="Checkmark" size={props.size ?? 16} />
}

/** broom for the clear-queue action */
export function IconBroom(props: IconProps) {
  return <FluentIcon name="Broom" size={props.size ?? 16} />
}

/** chevron down for the queue strip's expand toggle */
export function IconChevronDown(props: IconProps) {
  return <FluentIcon name="ChevronDown" size={props.size ?? 16} />
}

/** two bars: hold the queue where it is */
export function IconPause(props: IconProps) {
  return <FluentIcon name="Pause" size={props.size ?? 16} />
}

/** triangle: let the queue run again */
export function IconPlay(props: IconProps) {
  return <FluentIcon name="Play" size={props.size ?? 16} />
}
