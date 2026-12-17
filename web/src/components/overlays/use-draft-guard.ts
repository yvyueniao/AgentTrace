import { useEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router'

// Mount once for the active editor. Route changes and modal close share one decision.
export function useDraftGuard(dirty: boolean, close: () => void) {
  const saving = useRef(false)
  const blocker = useBlocker(() => dirty && !saving.current)
  const [confirming, ask] = useState(false)
  useEffect(() => {
    if (!dirty) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  function resume() {
    ask(false)
    blocker.reset?.()
  }
  function discard() {
    ask(false)
    blocker.proceed?.()
    close()
  }
  // A successful local save may navigate synchronously to the new record's page.
  function commit(save: () => void) {
    if (confirming || blocker.state === 'blocked') return
    saving.current = true
    try {
      save()
    } finally {
      saving.current = false
    }
  }
  const pending = confirming || blocker.state === 'blocked'
  const interaction = pending ? 'confirm' : dirty ? 'dirty' : 'edit'
  return {
    commit,
    interaction,
    confirming: pending,
    cancel: () => (dirty ? ask(true) : close()),
    resume,
    discard,
  } as const
}
