/**
 * 来件检查记录 —— 报告来件登记的逐项受理。
 *
 * 检查来件会把检查结果持久化在本机：预览阶段再编辑来件正文不会冲掉原检查
 * 结果，档案员与接班人可以共用同一份检查和实收凭据对照。
 *
 * 逐项受理：检查记录里的每一项单独待核、单独受理。受理时按检查快照（或
 * 已受理的补正）写入证据包并出具实收凭据，绝不取当前编辑中的来件正文，
 * 接班人实际领到的事项与登记时核准的用途一致。
 *
 * 用途冲突：同一来件编号补报改变用途的新稿时，新稿先挂起待裁定，可以
 *   - 受理为原待核项的补正：补正内容随原项接领，已收项保留原登记；
 *   - 维持旧稿待核，把新稿独立受理为一笔用途变更（须有实际可领的变更事项）。
 */

import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import type { Intake, IntakeItem } from './intake'
import { addEvidence, type Dossier } from './records'

export type CheckStatus = 'open' | 'draft' | 'correction' | 'change'
export type CheckItemState = 'pending' | 'received' | 'locked'
export type ReceiptBasis = 'original' | 'correction' | 'change'

export type ItemReview = {
  id: string
  at: string
  basis: 'original' | 'correction'
  audience: IntakeItem['audience']
  note: string
}

export type Correction = {
  checkId: string
  item: IntakeItem
  handover: string | null
  establishedAt: string
}

export type Receipt = {
  id: string
  checkId: string
  itemId: string
  sectionId: string
  report: string
  carrier: string
  kind: IntakeItem['kind']
  source: number
  audience: IntakeItem['audience']
  body: string
  basis: ReceiptBasis
  handover: string | null
  receivedAt: string
}

export type CheckItem = IntakeItem & {
  id: string
  state: CheckItemState
  correction: Correction | null
  reviews: ItemReview[]
}

export type IntakeCheck = {
  id: string
  report: string
  carrier: string
  handover: string | null
  status: CheckStatus
  baseCheckId: string | null
  items: CheckItem[]
  receipts: Receipt[]
  checkedAt: string
}

export type ConflictItem = {
  baseItemId: string
  draftItemId: string
  baseAudience: IntakeItem['audience']
  draftAudience: IntakeItem['audience']
}

const STORE_KEY = 'risk-report-desk:intake-checks'

function now(): string {
  return new Date().toISOString()
}

function snapshotItem(item: IntakeItem): IntakeItem {
  return { kind: item.kind, source: item.source, audience: item.audience, body: item.body }
}

function readStore(): Record<string, IntakeCheck> {
  try {
    const records: unknown = JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}')
    if (records && typeof records === 'object' && !Array.isArray(records)) return records as Record<string, IntakeCheck>
  } catch {
    // 存储不可读时按没有检查记录处理。
  }
  return {}
}

export function listChecks(): IntakeCheck[] {
  return Object.values(readStore())
    .filter(check => check && Array.isArray(check.items) && Array.isArray(check.receipts))
    .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
}

export function readCheck(id: string): IntakeCheck | null {
  const check = readStore()[id]
  return check && Array.isArray(check.items) && Array.isArray(check.receipts) ? check : null
}

function mustRead(id: string): IntakeCheck {
  const check = readCheck(id)
  if (!check) throw new Error('没有这份来件检查。')
  return check
}

function saveCheck(check: IntakeCheck): void {
  const records = readStore()
  Object.defineProperty(records, check.id, { value: check, enumerable: true, configurable: true })
  localStorage.setItem(STORE_KEY, JSON.stringify(records))
}

function sameItems(items: CheckItem[], intakeItems: IntakeItem[]): boolean {
  return items.length === intakeItems.length &&
    items.every((item, index) => {
      const other = intakeItems[index]
      return item.kind === other.kind && item.source === other.source &&
        item.audience === other.audience && item.body === other.body
    })
}

function findSourceRow(report: string, item: IntakeItem): EntryRow | undefined {
  return listRows(item.kind).find(row => Number(row.id) === item.source && String(row['报告编号'] ?? '') === report)
}

/**
 * 检查来件：新来件开张检查记录；同一来件编号内容一致时调出原检查结果；
 * 内容不一致的补报新稿挂起待裁定。检查结果落盘后不再受编辑中的正文影响。
 */
export function checkIntake(intake: Intake): { check: IntakeCheck; created: 'new' | 'existing' | 'draft' } {
  if (intake.handover &&
      !listRows('handover').some(row => String(row['报告编号'] ?? '') === intake.report && String(row['交接编号'] ?? '') === intake.handover)) {
    throw new Error(`来件关联的交班 ${intake.handover} 不存在。`)
  }
  const related = listChecks().filter(check => check.report === intake.report && check.carrier === intake.carrier)
  for (const candidate of related) {
    if (sameItems(candidate.items, intake.items)) return { check: candidate, created: 'existing' }
  }
  const base = related.find(check => check.status === 'open' && check.items.some(item => item.state === 'pending'))
  const check: IntakeCheck = {
    id: crypto.randomUUID(),
    report: intake.report,
    carrier: intake.carrier,
    handover: intake.handover,
    status: base ? 'draft' : 'open',
    baseCheckId: base ? base.id : null,
    items: intake.items.map(item => ({
      ...snapshotItem(item),
      id: crypto.randomUUID(),
      state: base ? 'locked' as const : 'pending' as const,
      correction: null,
      reviews: [],
    })),
    receipts: [],
    checkedAt: now(),
  }
  saveCheck(check)
  return { check, created: base ? 'draft' : 'new' }
}

/** 新稿与待核来件项的用途冲突：同一事项（证据类型 + 来源）用途不同即为冲突。 */
export function findConflicts(base: IntakeCheck, draft: IntakeCheck): ConflictItem[] {
  const conflicts: ConflictItem[] = []
  for (const baseItem of base.items) {
    if (baseItem.state !== 'pending') continue
    for (const draftItem of draft.items) {
      if (draftItem.kind === baseItem.kind && draftItem.source === baseItem.source && draftItem.audience !== baseItem.audience) {
        conflicts.push({
          baseItemId: baseItem.id,
          draftItemId: draftItem.id,
          baseAudience: baseItem.audience,
          draftAudience: draftItem.audience,
        })
      }
    }
  }
  return conflicts
}

/**
 * 把挂起的新稿受理为原待核项的补正：补正内容随原项接领，新稿本身不再
 * 单独接领；已收的来件项保留原登记，不受补正影响。
 */
export function establishCorrection(draftId: string): { base: IntakeCheck; draft: IntakeCheck; correctedItemIds: string[] } {
  const draft = mustRead(draftId)
  if (draft.status !== 'draft' || !draft.baseCheckId) throw new Error('这份新稿不在待裁定状态。')
  const base = mustRead(draft.baseCheckId)
  if (base.status !== 'open') throw new Error('原来件不在待受理状态。')
  const conflicts = findConflicts(base, draft).filter(conflict => {
    const item = base.items.find(entry => entry.id === conflict.baseItemId)
    return Boolean(item && !item.correction)
  })
  if (!conflicts.length) throw new Error('新稿与待核来件没有用途冲突，无需补正。')
  const establishedAt = now()
  for (const conflict of conflicts) {
    const baseItem = base.items.find(entry => entry.id === conflict.baseItemId)
    const draftItem = draft.items.find(entry => entry.id === conflict.draftItemId)
    if (!baseItem || !draftItem) continue
    baseItem.correction = { checkId: draft.id, item: snapshotItem(draftItem), handover: draft.handover, establishedAt }
  }
  draft.status = 'correction'
  saveCheck(base)
  saveCheck(draft)
  return { base, draft, correctedItemIds: conflicts.map(conflict => conflict.baseItemId) }
}

/**
 * 维持旧稿待核，把新稿独立受理为一笔用途变更：新稿里与待核项用途冲突的
 * 条目成为实际可领的变更事项，原待核项仍按原依据待办。
 */
export function acceptChange(draftId: string): { base: IntakeCheck; draft: IntakeCheck; changeItemIds: string[] } {
  const draft = mustRead(draftId)
  if (draft.status !== 'draft' || !draft.baseCheckId) throw new Error('这份新稿不在待裁定状态。')
  const base = mustRead(draft.baseCheckId)
  if (base.status !== 'open') throw new Error('原来件不在待受理状态。')
  const conflicts = findConflicts(base, draft)
  if (!conflicts.length) throw new Error('新稿没有可受理的用途变更。')
  for (const conflict of conflicts) {
    const draftItem = draft.items.find(entry => entry.id === conflict.draftItemId)
    if (draftItem && !findSourceRow(draft.report, draftItem)) {
      throw new Error(`报告 ${draft.report} 缺少来源 ${draftItem.source}，变更事项无法独立受理。`)
    }
  }
  for (const conflict of conflicts) {
    const draftItem = draft.items.find(entry => entry.id === conflict.draftItemId)
    if (draftItem) draftItem.state = 'pending'
  }
  draft.status = 'change'
  saveCheck(draft)
  return { base, draft, changeItemIds: conflicts.map(conflict => conflict.draftItemId) }
}

/** 接班人从原检查提交来件项复核：记录复核时的依据，尚未确认的新用途不影响本次复核。 */
export function reviewItem(checkId: string, itemId: string, note = ''): { check: IntakeCheck; review: ItemReview } {
  const check = mustRead(checkId)
  const item = check.items.find(entry => entry.id === itemId)
  if (!item) throw new Error('没有这项来件。')
  if (item.state !== 'pending') throw new Error('只有待核来件项可以提交复核。')
  const review: ItemReview = {
    id: crypto.randomUUID(),
    at: now(),
    basis: item.correction ? 'correction' : 'original',
    audience: item.correction ? item.correction.item.audience : item.audience,
    note,
  }
  item.reviews.push(review)
  saveCheck(check)
  return { check, review }
}

/**
 * 逐项受理：按检查快照（或已受理的补正）接领来件项，写入证据包并出具
 * 实收凭据。接领内容只取落盘的检查与补正，不取当前编辑中的来件正文。
 */
export function receiveItem(checkId: string, itemId: string, dossier: Dossier): { check: IntakeCheck; dossier: Dossier; receipt: Receipt } {
  const check = mustRead(checkId)
  if (check.status !== 'open' && check.status !== 'change') throw new Error('这份来件检查不在可受理状态。')
  const item = check.items.find(entry => entry.id === itemId)
  if (!item) throw new Error('没有这项来件。')
  if (item.state !== 'pending') throw new Error('这项来件不在待核状态。')
  const approved: IntakeItem = item.correction ? snapshotItem(item.correction.item) : snapshotItem(item)
  const basis: ReceiptBasis = item.correction ? 'correction' : check.status === 'change' ? 'change' : 'original'
  const handover = item.correction ? item.correction.handover : check.handover
  const source = findSourceRow(check.report, approved)
  if (!source) throw new Error(`报告 ${check.report} 缺少来源 ${approved.source}。`)
  const nextDossier = addEvidence(dossier, approved.kind, source, approved.body, approved.audience)
  const section = nextDossier.sectionList[nextDossier.sectionList.length - 1]
  const receipt: Receipt = {
    id: crypto.randomUUID(),
    checkId: check.id,
    itemId: item.id,
    sectionId: section.id,
    report: check.report,
    carrier: check.carrier,
    kind: approved.kind,
    source: approved.source,
    audience: approved.audience,
    body: approved.body,
    basis,
    handover,
    receivedAt: now(),
  }
  item.state = 'received'
  check.receipts.push(receipt)
  saveCheck(check)
  return { check, dossier: nextDossier, receipt }
}

/** 登记本批来件：把检查记录里仍待核的来件项全部受理（既有的整批接收行为）。 */
export function receivePending(checkId: string, dossier: Dossier): { check: IntakeCheck; dossier: Dossier; receipts: Receipt[] } {
  const check = mustRead(checkId)
  if (check.status !== 'open' && check.status !== 'change') throw new Error('这份来件检查不在可受理状态。')
  const pending = check.items.filter(item => item.state === 'pending')
  if (!pending.length) throw new Error('没有待受理的来件项。')
  const receipts: Receipt[] = []
  let nextDossier = dossier
  for (const item of pending) {
    const result = receiveItem(checkId, item.id, nextDossier)
    nextDossier = result.dossier
    receipts.push(result.receipt)
  }
  return { check: mustRead(checkId), dossier: nextDossier, receipts }
}
