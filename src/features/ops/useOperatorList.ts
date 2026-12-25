import { useCallback, useEffect, useRef, useState } from 'react'
import { getOpsAccessProblem, isSessionAccessIssue, type OpsAccessProblem } from './opsAccess'

interface ActionNotice {
  problem: OpsAccessProblem
  requiredRole?: string
  /** Re-runs the refused action. Without it, retry reloads the list. */
  retry?: () => void
}

interface OperatorListOptions<T> {
  /** A module-level function: a new identity loads the list again. */
  fetchItems: () => Promise<T[]>
  loadErrorMessage: string
  /** Gets the whole list after every good load and status change, with when the list was loaded. */
  onItemsChange?: (items: T[], loadedAt: number) => void
}

function withoutKey<V>(record: Record<string, V>, key: string): Record<string, V> {
  const next = { ...record }
  delete next[key]
  return next
}

/** The list of an operator screen (/ops/feedback, /ops/centers): loading, refusals and a status change per row. */
export function useOperatorList<T extends { id: string }, S extends string>(
  { fetchItems, loadErrorMessage, onItemsChange }: OperatorListOptions<T>,
) {
  const [items, setItems] = useState<T[]>([])
  /** The list after the latest change, ahead of the re-render, so changes that finish together build on each other. */
  const itemsRef = useRef<T[]>([])
  const [loadedAt, setLoadedAt] = useState(0)
  const loadedAtRef = useRef(0)
  /** Finished status changes so far, and the count at each item's latest one. */
  const changeCountRef = useRef(0)
  const changedAtRef = useRef(new Map<string, number>())
  const onItemsChangeRef = useRef(onItemsChange)
  const [isInitialLoading, setIsInitialLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [screenProblem, setScreenProblem] = useState<OpsAccessProblem | null>(null)
  const [actionNotice, setActionNotice] = useState<ActionNotice | null>(null)
  /** Status each in-flight request is moving to, keyed by item id, so rows update independently. */
  const [updatingById, setUpdatingById] = useState<Record<string, S>>({})
  const hasLoadedRef = useRef(false)

  // Must stay before the load effect, so the first load already hands its list over.
  useEffect(() => {
    onItemsChangeRef.current = onItemsChange
  }, [onItemsChange])

  const commitItems = useCallback((next: T[], share: boolean) => {
    itemsRef.current = next
    setItems(next)
    // Also after the screen is gone: a change that finishes later must still reach the badges.
    if (share) onItemsChangeRef.current?.(next, loadedAtRef.current)
  }, [])

  const loadItems = useCallback(async (mode: 'initial' | 'refresh' = 'refresh') => {
    if (mode === 'initial') {
      setIsInitialLoading(true)
    } else {
      setIsRefreshing(true)
    }

    setError(null)
    const changesBefore = changeCountRef.current

    try {
      const listed = await fetchItems()
      // A status change that finished while the list was on its way is newer than the list's copy of that row.
      const current = new Map(itemsRef.current.map((item) => [item.id, item]))
      const nextItems = changeCountRef.current === changesBefore
        ? listed
        : listed.map((item) => ((changedAtRef.current.get(item.id) ?? 0) > changesBefore ? current.get(item.id) ?? item : item))
      loadedAtRef.current = Date.now()
      setLoadedAt(loadedAtRef.current)
      commitItems(nextItems, true)
      setScreenProblem(null)
      setActionNotice(null)
      hasLoadedRef.current = true
    } catch (loadError) {
      const problem = getOpsAccessProblem(loadError)
      if (problem?.issue === 'rate_limited' && hasLoadedRef.current) {
        // Keep the list the operator is working on; only this refresh was refused.
        // A full-screen notice that is already showing switches to the wait message.
        setScreenProblem((current) => (current ? problem : current))
        setActionNotice({ problem })
        return
      }
      if (problem) {
        setScreenProblem(problem)
        commitItems([], false)
        return
      }

      setScreenProblem(null)
      setError(loadErrorMessage)
    } finally {
      if (mode === 'initial') {
        setIsInitialLoading(false)
      } else {
        setIsRefreshing(false)
      }
    }
  }, [commitItems, fetchItems, loadErrorMessage])

  useEffect(() => {
    void loadItems('initial')
  }, [loadItems])

  function reportActionError(actionError: unknown, requiredRole: string, retry: () => void, showFailure: () => void) {
    const problem = getOpsAccessProblem(actionError)
    if (!problem) {
      showFailure()
      return
    }
    // Sign-in and MFA hold for every call, so they replace the screen. A missing role or an overdue
    // monthly review belongs to the refused action's role: the list (reader) stays.
    if (isSessionAccessIssue(problem.issue)) {
      setScreenProblem(problem)
      return
    }
    setActionNotice({ problem, requiredRole, retry })
  }

  async function changeStatus(
    id: string,
    nextStatus: S,
    send: () => Promise<T>,
    onError: (error: unknown) => void,
  ): Promise<T | null> {
    setUpdatingById((prev) => ({ ...prev, [id]: nextStatus }))

    try {
      const updatedItem = await send()
      changeCountRef.current += 1
      changedAtRef.current.set(id, changeCountRef.current)
      // The status API returns the row without the list-only fields (lab name, requester domain); keep them.
      commitItems(itemsRef.current.map((current) => current.id === id ? { ...current, ...updatedItem } : current), true)
      setActionNotice(null)
      return updatedItem
    } catch (updateError) {
      onError(updateError)
      return null
    } finally {
      setUpdatingById((prev) => withoutKey(prev, id))
    }
  }

  function clearActionNotice() {
    setActionNotice(null)
  }

  return {
    items, loadedAt, isInitialLoading, isRefreshing, error, screenProblem, actionNotice, clearActionNotice,
    updatingById, loadItems, changeStatus, reportActionError,
  }
}
