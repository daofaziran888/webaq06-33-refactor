/**
 * 关键链路断言测试 — 报告来件登记逐项受理
 *
 * 安全对抗要素覆盖:
 *   检查结果持久化 → checkIntake / listChecks
 *   逐项受理与实收凭据 → receiveItem / receivePending
 *   用途冲突补正 → establishCorrection
 *   独立用途变更 → acceptChange
 *   接收不取当前编辑内容 → receiveItem 只读落盘检查快照
 *   公开副本只含真正接收并获准的内容 → eligibleSections / issueEdition
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { readIntake, type Intake } from './intake'
import {
  acceptChange,
  checkIntake,
  establishCorrection,
  findConflicts,
  listChecks,
  readCheck,
  receiveItem,
  receivePending,
  reviewItem,
} from './checks'
import { reportContent } from './content'
import { eligibleSections, issueEdition, readDossier, type Dossier } from './records'

// Mock localStorage
const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  if (typeof globalThis !== 'undefined') {
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
      configurable: true,
    })
  }
})

// 旧来件：第一项拟公开，第二项内部复核（含内阅列表）
const INTAKE_V1 = {
  report: 'REPO-0001',
  carrier: 'IN-0912',
  items: [
    { kind: 'indicator', source: 901, audience: 'public', body: '<p>复测备用率 <strong>76%</strong>。</p>' },
    { kind: 'review', source: 901, audience: 'review', body: '<p>复核员补记 <em>需复测</em>。</p><ul><li>内阅列表</li></ul>' },
  ],
}

// 补报新稿：第二项改变用途（内部复核 → 拟公开），关联交班 HD-0911
const INTAKE_V2 = {
  report: 'REPO-0001',
  carrier: 'IN-0912',
  handover: 'HD-0911',
  items: [
    { kind: 'indicator', source: 901, audience: 'public', body: '<p>复测备用率 <strong>76%</strong>。</p>' },
    { kind: 'review', source: 901, audience: 'public', body: '<p>复核员补记 <em>需复测</em>，拟转为公开。</p>' },
  ],
}

function intakeOf(value: unknown): Intake {
  return readIntake(JSON.stringify(value))
}

function checkV1() {
  const result = checkIntake(intakeOf(INTAKE_V1))
  if (result.created !== 'new') throw new Error('应开张新检查')
  return result.check
}

function acceptSection(dossier: Dossier, sectionId: string): Dossier {
  return {
    ...dossier,
    sectionList: dossier.sectionList.map(section =>
      section.id === sectionId ? { ...section, decision: 'accepted' as const } : section,
    ),
  }
}

// ========== 来件解析 ==========
describe('来件解析', () => {
  it('应解析关联交班，缺省为 null', () => {
    const without = intakeOf(INTAKE_V1)
    expect(without.handover).toBeNull()
    const withHandover = intakeOf(INTAKE_V2)
    expect(withHandover.handover).toBe('HD-0911')
  })

  it('关联交班类型非法应拒绝', () => {
    expect(() => intakeOf({ ...INTAKE_V1, handover: 901 })).toThrow('来件应提供报告编号、来件编号和证据条目。')
  })
})

// ========== 检查结果持久化 ==========
describe('检查结果持久化', () => {
  it('检查结果落盘，同一来件重复检查调出原结果', () => {
    const check = checkV1()
    expect(check.status).toBe('open')
    expect(check.items.map(item => item.state)).toEqual(['pending', 'pending'])

    const again = checkIntake(intakeOf(INTAKE_V1))
    expect(again.created).toBe('existing')
    expect(again.check.id).toBe(check.id)
    expect(listChecks().map(entry => entry.id)).toContain(check.id)
  })

  it('检查快照不受后续编辑影响', () => {
    const check = checkV1()
    const edited = intakeOf(INTAKE_V1)
    edited.items[1].audience = 'public'
    edited.items[1].body = '<p>篡改正文</p>'

    const persisted = readCheck(check.id)!
    expect(persisted.items[1].audience).toBe('review')
    expect(persisted.items[1].body).toContain('需复测')
  })

  it('关联交班必须真实存在', () => {
    expect(() => checkIntake(intakeOf({ ...INTAKE_V2, carrier: 'IN-0999', handover: 'HD-9999' }))).toThrow('交班')
    const ok = checkIntake(intakeOf({ ...INTAKE_V2, carrier: 'IN-0999' }))
    expect(ok.created).toBe('new')
    expect(ok.check.handover).toBe('HD-0911')
  })
})

// ========== 逐项受理与实收凭据 ==========
describe('逐项受理与实收凭据', () => {
  it('只收第一项，第二项仍未确认，凭据留档可对照', () => {
    const check = checkV1()
    const dossier = readDossier('REPO-0001')
    const result = receiveItem(check.id, check.items[0].id, dossier)

    expect(result.dossier.sectionList.length).toBe(1)
    expect(result.dossier.sectionList[0].kind).toBe('indicator')
    expect(result.dossier.sectionList[0].audience).toBe('public')
    expect(result.receipt.basis).toBe('original')
    expect(result.receipt.audience).toBe('public')
    expect(result.receipt.sectionId).toBe(result.dossier.sectionList[0].id)

    const persisted = readCheck(check.id)!
    expect(persisted.items[0].state).toBe('received')
    expect(persisted.items[1].state).toBe('pending')
    expect(persisted.receipts.length).toBe(1)
  })

  it('整批登记保持既有接收行为', () => {
    const check = checkV1()
    const result = receivePending(check.id, readDossier('REPO-0001'))

    expect(result.receipts.length).toBe(2)
    expect(result.dossier.sectionList.map(section => section.audience)).toEqual(['public', 'review'])
    expect(result.dossier.sectionList[1].body).toContain('内阅列表')
    expect(result.check.items.every(item => item.state === 'received')).toBe(true)
  })

  it('逐项受理后整批登记只收剩余待核项，已收第一项保留原登记', () => {
    const check = checkV1()
    const first = receiveItem(check.id, check.items[0].id, readDossier('REPO-0001'))
    const rest = receivePending(check.id, first.dossier)

    expect(rest.receipts.length).toBe(1)
    expect(rest.dossier.sectionList.length).toBe(2)
    expect(rest.dossier.sectionList[0].id).toBe(first.receipt.sectionId)
    expect(readCheck(check.id)!.receipts.length).toBe(2)
  })

  it('已收或挂起的来件项不能重复受理', () => {
    const check = checkV1()
    const dossier = readDossier('REPO-0001')
    const first = receiveItem(check.id, check.items[0].id, dossier)
    expect(() => receiveItem(check.id, check.items[0].id, first.dossier)).toThrow('不在待核状态')
    expect(() => receivePending('missing-check', dossier)).toThrow('没有这份来件检查')
  })
})

// ========== 用途冲突：受理为补正 ==========
describe('补报新稿受理为补正', () => {
  function prepare() {
    const base = checkV1()
    const dossier = readDossier('REPO-0001')
    const first = receiveItem(base.id, base.items[0].id, dossier)
    const draft = checkIntake(intakeOf(INTAKE_V2))
    return { base, first, draft }
  }

  it('补报改变用途的新稿挂起待裁定并检出冲突', () => {
    const { base, draft } = prepare()
    expect(draft.created).toBe('draft')
    expect(draft.check.status).toBe('draft')
    expect(draft.check.baseCheckId).toBe(base.id)
    expect(draft.check.items.every(item => item.state === 'locked')).toBe(true)

    const conflicts = findConflicts(readCheck(base.id)!, readCheck(draft.check.id)!)
    expect(conflicts.length).toBe(1)
    expect(conflicts[0].baseAudience).toBe('review')
    expect(conflicts[0].draftAudience).toBe('public')
  })

  it('补正成立后按新稿关联交班接领原第二项，已收首项保留原登记', () => {
    const { base, first, draft } = prepare()

    // 接手人从原检查提交一次第二项复核，尚未收到新用途确认
    const review = reviewItem(base.id, base.items[1].id)
    expect(review.review.basis).toBe('original')
    expect(review.review.audience).toBe('review')

    const established = establishCorrection(draft.check.id)
    expect(established.correctedItemIds).toEqual([base.items[1].id])
    expect(readCheck(draft.check.id)!.status).toBe('correction')
    const corrected = readCheck(base.id)!.items[1]
    expect(corrected.correction!.item.audience).toBe('public')
    expect(corrected.correction!.handover).toBe('HD-0911')

    // 补正成立时只可领原第二项的补正：新稿本身不能接领，首项不能重复接领
    expect(() => receiveItem(draft.check.id, draft.check.items[1].id, first.dossier)).toThrow('不在可受理状态')
    expect(() => receiveItem(base.id, base.items[0].id, first.dossier)).toThrow('不在待核状态')

    // 随后按新稿的关联交班实际接领第二项，不另选该接领哪个来件
    const received = receiveItem(base.id, base.items[1].id, first.dossier)
    expect(received.receipt.basis).toBe('correction')
    expect(received.receipt.handover).toBe('HD-0911')
    expect(received.receipt.audience).toBe('public')

    const sections = received.dossier.sectionList
    expect(sections.length).toBe(2)
    expect(sections[0].id).toBe(first.receipt.sectionId)
    expect(sections[0].body).toContain('76%')
    expect(sections[1].audience).toBe('public')
    expect(sections[1].body).toContain('拟转为公开')
  })

  it('没有用途冲突的新稿不能补正', () => {
    const base = checkV1()
    receiveItem(base.id, base.items[0].id, readDossier('REPO-0001'))
    const samePurpose = checkIntake(intakeOf({
      ...INTAKE_V2,
      items: [INTAKE_V2.items[0], { ...INTAKE_V2.items[1], audience: 'review' }],
    }))
    expect(samePurpose.created).toBe('draft')
    expect(() => establishCorrection(samePurpose.check.id)).toThrow('无需补正')
  })
})

// ========== 用途冲突：独立受理用途变更 ==========
describe('独立受理用途变更', () => {
  it('旧稿第二项仍按原依据待办，变更事项实际可领', () => {
    const base = checkV1()
    const first = receiveItem(base.id, base.items[0].id, readDossier('REPO-0001'))
    const draft = checkIntake(intakeOf(INTAKE_V2)).check

    const accepted = acceptChange(draft.id)
    expect(accepted.changeItemIds).toEqual([draft.items[1].id])
    const changeCheck = readCheck(draft.id)!
    expect(changeCheck.status).toBe('change')
    expect(changeCheck.items[0].state).toBe('locked')
    expect(changeCheck.items[1].state).toBe('pending')

    // 原第二项仍按原依据待办：维持待核且没有补正
    const baseItem = readCheck(base.id)!.items[1]
    expect(baseItem.state).toBe('pending')
    expect(baseItem.correction).toBeNull()

    // 原第二项按原依据接领，变更事项按新用途接领
    const original = receiveItem(base.id, base.items[1].id, first.dossier)
    expect(original.receipt.basis).toBe('original')
    expect(original.receipt.audience).toBe('review')
    const changed = receiveItem(draft.id, draft.items[1].id, original.dossier)
    expect(changed.receipt.basis).toBe('change')
    expect(changed.receipt.audience).toBe('public')
    expect(changed.receipt.handover).toBe('HD-0911')
    expect(changed.dossier.sectionList.length).toBe(3)
  })

  it('独立受理须有实际可领的变更事项', () => {
    // 原来件的第二项本身登记了尚未补录的来源
    const base = checkIntake(intakeOf({
      report: 'REPO-0001',
      carrier: 'IN-0913',
      items: [{ kind: 'review', source: 999, audience: 'review', body: '<p>待补来源的复核。</p>' }],
    })).check
    expect(base.status).toBe('open')
    const draft = checkIntake(intakeOf({
      report: 'REPO-0001',
      carrier: 'IN-0913',
      handover: 'HD-0911',
      items: [{ kind: 'review', source: 999, audience: 'public', body: '<p>待补来源的复核，拟公开。</p>' }],
    })).check
    expect(draft.status).toBe('draft')
    expect(() => acceptChange(draft.id)).toThrow('缺少来源 999')
    expect(readCheck(draft.id)!.status).toBe('draft')
  })

  it('没有用途冲突的新稿不能独立受理', () => {
    const base = checkV1()
    receiveItem(base.id, base.items[0].id, readDossier('REPO-0001'))
    const samePurpose = checkIntake(intakeOf({
      ...INTAKE_V2,
      items: [INTAKE_V2.items[0], { ...INTAKE_V2.items[1], audience: 'review' }],
    }))
    expect(() => acceptChange(samePurpose.check.id)).toThrow('没有可受理的用途变更')
  })
})

// ========== 接收不取当前编辑内容 ==========
describe('接收只按落盘检查', () => {
  it('预览保留旧检查时，接收仍按检查快照而非当前编辑内容', () => {
    const check = checkV1()
    // 预览阶段编辑来件正文：新稿未检查、未受理，只停留在编辑中
    const edited = intakeOf(INTAKE_V1)
    edited.items[1].audience = 'public'
    edited.items[1].body = '<p>未经核准的变更用途</p>'

    const result = receiveItem(check.id, check.items[1].id, readDossier('REPO-0001'))
    expect(result.receipt.audience).toBe('review')
    expect(result.receipt.body).toContain('需复测')
    const section = result.dossier.sectionList[0]
    expect(section.audience).toBe('review')
    expect(section.body).not.toContain('未经核准')
  })

  it('挂起的新稿未裁定前不能接领', () => {
    const base = checkV1()
    receiveItem(base.id, base.items[0].id, readDossier('REPO-0001'))
    const draft = checkIntake(intakeOf(INTAKE_V2)).check
    expect(() => receiveItem(draft.id, draft.items[1].id, readDossier('REPO-0001'))).toThrow('不在可受理状态')
  })
})

// ========== 公开副本只含真正接收并获准的内容 ==========
describe('公开副本可见性', () => {
  it('检查但未接收的来件不进入证据包', () => {
    checkV1()
    expect(readDossier('REPO-0001').sectionList.length).toBe(0)
  })

  it('公开预览与签发只取真正接收并获准的内容', () => {
    const check = checkV1()
    const received = receivePending(check.id, readDossier('REPO-0001'))
    // 已接收但未确认：不能签发
    expect(eligibleSections(received.dossier)).toEqual([])

    const [first, second] = received.dossier.sectionList
    let dossier = acceptSection(received.dossier, first.id)
    // 第二项是内部复核用途，即使确认也不进公开副本
    dossier = acceptSection(dossier, second.id)
    const eligible = eligibleSections(dossier)
    expect(eligible.map(section => section.id)).toEqual([first.id])

    const issued = issueEdition(dossier)
    expect(issued.editions.length).toBe(1)
    expect(issued.editions[0].sections.map(section => section.id)).toEqual([first.id])
  })

  it('前一班检查保留内阅列表，公开副本只保留普通重点', () => {
    const body = INTAKE_V1.items[1].body
    const review = document.createElement('div')
    review.append(reportContent(body, 'review'))
    expect(review.querySelector('li')!.textContent).toBe('内阅列表')
    expect(review.querySelector('em')!.textContent).toBe('需复测')

    const publicView = document.createElement('div')
    publicView.append(reportContent(body, 'public'))
    expect(publicView.querySelector('ul,li')).toBeNull()
    expect(publicView.querySelector('em')!.textContent).toBe('需复测')
  })
})

// ========== 复核记录 ==========
describe('来件项复核', () => {
  it('已收来件项不能再提交复核', () => {
    const check = checkV1()
    receiveItem(check.id, check.items[0].id, readDossier('REPO-0001'))
    expect(() => reviewItem(check.id, check.items[0].id)).toThrow('只有待核来件项可以提交复核')
  })

  it('补正成立后复核依据为补正', () => {
    const base = checkV1()
    receiveItem(base.id, base.items[0].id, readDossier('REPO-0001'))
    const draft = checkIntake(intakeOf(INTAKE_V2)).check
    establishCorrection(draft.id)
    const review = reviewItem(base.id, base.items[1].id)
    expect(review.review.basis).toBe('correction')
    expect(review.review.audience).toBe('public')
  })
})
