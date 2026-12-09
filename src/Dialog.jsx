import { useEffect, useId, useRef } from 'react'

// One modal behaviour for every pop-up panel (the job detail, the hours
// correction forms, the delete-account confirm, the application detail):
//   - it is announced as a dialog with its title (role, aria-modal, aria-labelledby)
//   - focus moves into it when it opens, and Tab stays inside it
//   - Escape closes it, unless `canClose` is false (a delete in flight)
//   - focus returns to whatever opened it when it closes
// Only the TOP dialog answers Escape, so a panel stacked over another (the
// Team Hours adjust panel over a member's history) closes alone. The history
// view keeps its own copy of this rule with its `covered` prop
// (AttendanceHistory.jsx), which predates this hook.
//
// `canClose={false}` keeps a panel open on Escape: the Team Hours adjust panels
// hold a half-typed manual session, and tools/e2e/features/display-history.mjs
// requires Escape there to keep both the panel and the history under it.
//
// The panel is named by its first heading (h1 to h3), so a caller needs no id.
// Usage, where a hook cannot be called (inside a render callback):
//   <div className="x-backdrop" onClick={onClose}>
//     <DialogPanel className="x-modal" onClose={onClose}>
//       <h2>Title</h2> ...

const stack = []
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function useDialog(onClose, { canClose = true } = {}) {
  const titleId = useId()
  const ref = useRef(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const canCloseRef = useRef(canClose)
  canCloseRef.current = canClose

  useEffect(() => {
    const token = {}
    stack.push(token)
    const opener = document.activeElement
    const el = ref.current
    const heading = el?.querySelector('h1, h2, h3')
    if (heading) {
      if (!heading.id) heading.id = titleId
      el.setAttribute('aria-labelledby', heading.id)
    }
    // Focus the first field if there is one (a form opens ready to type),
    // otherwise the panel itself, so a screen reader starts at the title.
    const first = el?.querySelector('input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])')
    if (first && !window.matchMedia?.('(pointer: coarse)').matches) first.focus({ preventScroll: true })
    else el?.focus({ preventScroll: true })

    const onKey = e => {
      if (stack[stack.length - 1] !== token || e.defaultPrevented) return
      if (e.key === 'Escape') {
        if (!canCloseRef.current) return
        e.preventDefault()
        onCloseRef.current?.()
        return
      }
      if (e.key !== 'Tab' || !el) return
      const items = [...el.querySelectorAll(FOCUSABLE)].filter(n => n.offsetParent !== null || n === document.activeElement)
      if (items.length === 0) { e.preventDefault(); el.focus(); return }
      const head = items[0]
      const tail = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === head || document.activeElement === el)) { e.preventDefault(); tail.focus() }
      else if (!e.shiftKey && document.activeElement === tail) { e.preventDefault(); head.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      const i = stack.indexOf(token)
      if (i >= 0) stack.splice(i, 1)
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true })
    }
  }, [])

  return {
    titleId,
    props: { ref, role: 'dialog', 'aria-modal': 'true', tabIndex: -1 },
  }
}

/** The panel inside a backdrop. Clicks inside it never reach the backdrop's close. */
export function DialogPanel({ onClose, canClose = true, children, ...rest }) {
  const dlg = useDialog(onClose, { canClose })
  return (
    <div {...rest} {...dlg.props} onClick={e => e.stopPropagation()}>
      {children}
    </div>
  )
}
