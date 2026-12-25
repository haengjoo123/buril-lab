import type { SafetyCenterStatus } from '../safety-center/types'
import { kstDayNumber } from '../../utils/kstDate'

/** A pending request older than this many days is shown in orange so it gets picked up first. */
export const APPROVAL_WAIT_WARNING_DAYS = 3

export type ApprovalStatusFilter = 'all' | SafetyCenterStatus

export type ApprovalStatusCounts = Record<ApprovalStatusFilter, number>

interface ApprovalQueueItem {
  status: SafetyCenterStatus
  created_at: string
}

function toTime(value: string): number {
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : 0
}

/**
 * Days a request has waited, counted on the Asia/Seoul calendar: 0 = created today, 1 = yesterday
 * (even at 23:00), never negative. Matches the dates shown next to each request.
 */
export function getWaitingDays(createdAt: string, now: number): number {
  const created = Date.parse(createdAt)
  if (!Number.isFinite(created)) return 0
  return Math.max(0, kstDayNumber(now) - kstDayNumber(created))
}

export function countApprovalsByStatus(items: ReadonlyArray<{ status: SafetyCenterStatus }>): ApprovalStatusCounts {
  const counts: ApprovalStatusCounts = { all: items.length, pending: 0, approved: 0, rejected: 0 }
  for (const item of items) counts[item.status] += 1
  return counts
}

/**
 * Pending requests come first and oldest first, so the longest wait is on top.
 * Decided requests keep the newest-first order the server returns.
 */
export function sortApprovalQueue<T extends ApprovalQueueItem>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const aPending = a.status === 'pending'
    const bPending = b.status === 'pending'
    if (aPending !== bPending) return aPending ? -1 : 1
    return aPending
      ? toTime(a.created_at) - toTime(b.created_at)
      : toTime(b.created_at) - toTime(a.created_at)
  })
}
