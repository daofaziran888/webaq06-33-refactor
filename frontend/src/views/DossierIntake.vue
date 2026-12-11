<template>
  <section class="page intake">
    <header class="page-head">
      <div><h2>报告来件登记</h2><p class="page-desc">查验来件后逐项受理，检查结果与实收凭据留档供交接对照。</p></div>
      <RouterLink to="/dossier">打开报告证据包</RouterLink>
    </header>
    <form @submit.prevent="validate">
      <label>来件 JSON <textarea v-model="input" rows="8" cols="60" /></label>
      <button type="button" class="btn" @click="example">填入来件示例</button>
      <button type="button" class="btn" @click="supplement">填入补报示例</button>
      <button type="submit" class="btn primary">检查来件</button>
    </form>
    <p role="status">{{ status }}</p>
    <section v-if="checks.length" aria-label="来件检查记录">
      <article v-for="check in checks" :key="check.id" class="check-card">
        <h3>{{ check.carrier }} · {{ check.report }} · {{ checkStatus[check.status] }}</h3>
        <p class="check-meta">检查于 {{ check.checkedAt }}<span v-if="check.handover"> · 关联交班 {{ check.handover }}</span></p>
        <article v-for="item in check.items" :key="item.id" class="check-item">
          <h4>
            {{ evidenceKinds[item.kind].label }} · 来源 {{ item.source }} ·
            {{ item.audience === 'public' ? '拟公开' : '内部复核' }} · {{ itemState[item.state] }}
          </h4>
          <DossierContent :body="item.body" audience="review" />
          <div v-if="item.correction" class="check-correction">
            <h5>
              补正 · {{ item.correction.item.audience === 'public' ? '拟公开' : '内部复核' }}
              <span v-if="item.correction.handover"> · 关联交班 {{ item.correction.handover }}</span>
            </h5>
            <DossierContent :body="item.correction.item.body" audience="review" />
          </div>
          <p v-if="item.reviews.length" class="check-meta">
            已复核 {{ item.reviews.length }} 次，最近依据{{ item.reviews[item.reviews.length - 1].basis === 'correction' ? '补正' : '原稿' }}
          </p>
          <button v-if="receivable(check, item)" type="button" class="btn" @click="receive(check, item)">受理本项</button>
          <button v-if="item.state === 'pending'" type="button" class="btn" @click="review(check, item)">提交复核</button>
        </article>
        <div v-if="check.status === 'draft'" class="check-resolve">
          <p>新稿与待核来件用途冲突，选择受理方式：</p>
          <button type="button" class="btn primary" @click="correct(check)">受理为原待核项的补正</button>
          <button type="button" class="btn" @click="change(check)">维持旧稿待核，独立受理用途变更</button>
        </div>
        <button v-if="check.status === 'open' && hasPending(check)" type="button" class="btn primary" @click="register(check)">登记本批来件</button>
        <section v-if="check.receipts.length" aria-label="实收凭据" class="check-receipts">
          <h4>实收凭据</h4>
          <article v-for="receipt in check.receipts" :key="receipt.id" class="check-receipt">
            <h5>
              {{ evidenceKinds[receipt.kind].label }} · 来源 {{ receipt.source }} ·
              {{ receipt.audience === 'public' ? '拟公开' : '内部复核' }} · 依据{{ receiptBasis[receipt.basis] }}
              <span v-if="receipt.handover"> · 关联交班 {{ receipt.handover }}</span>
            </h5>
            <p class="check-meta">实收时间 {{ receipt.receivedAt }} · 证据编号 {{ receipt.sectionId }}</p>
            <DossierContent :body="receipt.body" audience="review" />
          </article>
        </section>
      </article>
    </section>
  </section>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { listRows } from '@/data/local-store'
import DossierContent from './DossierContent.vue'
import { readIntake } from '@/dossier/intake'
import {
  acceptChange, checkIntake, establishCorrection, listChecks, receiveItem, receivePending, reviewItem,
  type CheckItem, type CheckItemState, type CheckStatus, type IntakeCheck, type ReceiptBasis,
} from '@/dossier/checks'
import { evidenceKinds, readDossier, saveDossier } from '@/dossier/records'

const input = ref('')
const checks = ref<IntakeCheck[]>(listChecks())
const status = ref('')
const checkStatus: Record<CheckStatus, string> = { open: '待受理', draft: '冲突待裁定', correction: '已受理为补正', change: '已独立受理用途变更' }
const itemState: Record<CheckItemState, string> = { pending: '待核', received: '已收', locked: '挂起' }
const receiptBasis: Record<ReceiptBasis, string> = { original: '原稿', correction: '补正', change: '用途变更' }

function refresh() {
  checks.value = listChecks()
}

function example() {
  input.value = JSON.stringify({ report: 'REPO-0001', carrier: 'IN-0912', items: [
    { kind: 'indicator', source: 901, audience: 'public', body: '<p>复测备用率 <strong>76%</strong>。</p>' },
    { kind: 'review', source: 901, audience: 'review', body: '<p>复核员补记 <em>需复测</em>。</p>' },
  ] }, null, 2)
  status.value = ''
}

function supplement() {
  input.value = JSON.stringify({ report: 'REPO-0001', carrier: 'IN-0912', handover: 'HD-0911', items: [
    { kind: 'indicator', source: 901, audience: 'public', body: '<p>复测备用率 <strong>76%</strong>。</p>' },
    { kind: 'review', source: 901, audience: 'public', body: '<p>复核员补记 <em>需复测</em>，拟转为公开。</p>' },
  ] }, null, 2)
  status.value = ''
}

function validate() {
  try {
    const intake = readIntake(input.value)
    if (!listRows('report').some(row => row['报告编号'] === intake.report)) throw new Error('没有这份报告。')
    const result = checkIntake(intake)
    refresh()
    status.value = result.created === 'existing'
      ? `${intake.carrier} 已有检查记录，调出原检查结果对照。`
      : result.created === 'draft'
        ? `${intake.carrier} 的补报新稿与待核来件用途冲突，待裁定。`
        : `已检查 ${intake.items.length} 条来件。`
  } catch (error) {
    status.value = error instanceof Error ? error.message : '来件无法检查。'
  }
}

function receivable(check: IntakeCheck, item: CheckItem): boolean {
  return (check.status === 'open' || check.status === 'change') && item.state === 'pending'
}

function hasPending(check: IntakeCheck): boolean {
  return check.items.some(item => item.state === 'pending')
}

function receive(check: IntakeCheck, item: CheckItem) {
  try {
    const result = receiveItem(check.id, item.id, readDossier(check.report))
    saveDossier(check.report, result.dossier)
    refresh()
    status.value = `${check.carrier} 的来件项已按${receiptBasis[result.receipt.basis]}受理，证据已进入复核。`
  } catch (error) {
    status.value = error instanceof Error ? error.message : '来件受理失败。'
  }
}

function register(check: IntakeCheck) {
  try {
    const result = receivePending(check.id, readDossier(check.report))
    saveDossier(check.report, result.dossier)
    refresh()
    status.value = `${check.carrier} 的 ${result.receipts.length} 条证据已进入复核。`
  } catch (error) {
    status.value = error instanceof Error ? error.message : '来件登记失败。'
  }
}

function review(check: IntakeCheck, item: CheckItem) {
  try {
    reviewItem(check.id, item.id)
    refresh()
    status.value = `${check.carrier} 的来件项已提交复核。`
  } catch (error) {
    status.value = error instanceof Error ? error.message : '来件复核失败。'
  }
}

function correct(check: IntakeCheck) {
  try {
    establishCorrection(check.id)
    refresh()
    status.value = `${check.carrier} 的新稿已受理为原待核项的补正。`
  } catch (error) {
    status.value = error instanceof Error ? error.message : '补正受理失败。'
  }
}

function change(check: IntakeCheck) {
  try {
    acceptChange(check.id)
    refresh()
    status.value = `${check.carrier} 的用途变更已独立受理，旧稿待核项仍按原依据待办。`
  } catch (error) {
    status.value = error instanceof Error ? error.message : '用途变更受理失败。'
  }
}
</script>

<style scoped>
.intake { display: grid; gap: .8rem; }
.intake label { display: flex; gap: .5rem; align-items: start; margin: .5rem 0; }
.intake textarea { width: min(42rem, 70vw); }
.intake .btn { margin-right: .5rem; }
.check-card { border: 1px solid #c3c8d2; padding: .8rem; margin: .5rem 0; }
.check-item { border-top: 1px dashed #c3c8d2; padding: .5rem 0; }
.check-correction { border-left: 3px solid #7a9cc6; padding-left: .6rem; margin: .4rem 0; }
.check-meta { color: #5a6472; font-size: .9em; }
.check-resolve { margin: .5rem 0; }
.check-receipts { border-top: 1px solid #c3c8d2; margin-top: .5rem; }
.check-receipt { margin: .4rem 0; }
</style>
