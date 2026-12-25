<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-vue-next'
import { tr } from '../lib/preferences'

const props = defineProps({
  error: {
    type: Boolean,
    default: false,
  },
  title: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['close'])

const dialogRef = ref(null)
const isOpen = ref(false)
const modalTitle = ref('')
const modalMessage = ref('')
const confirmLabel = ref('')
const cancelLabel = ref('')
const modalTone = ref('primary')
const declarativeMode = ref(false)

let pendingResolve = null

function openDialog() {
  const el = dialogRef.value
  if (!el) return
  if (!el.open) {
    el.showModal()
  }
  isOpen.value = true
}

function finish(result) {
  const el = dialogRef.value
  if (el?.open) {
    el.close()
  }
  isOpen.value = false
  if (pendingResolve) {
    const resolve = pendingResolve
    pendingResolve = null
    resolve(result)
  }
  if (declarativeMode.value) {
    emit('close')
  }
}

function onDialogClick(event) {
  if (event.target === dialogRef.value) {
    finish(false)
  }
}

function ask(message, actionLabel = '', options = {}) {
  declarativeMode.value = false
  modalMessage.value = message
  modalTitle.value = options.title || tr('ยืนยันการดำเนินการ', 'Confirm Action')
  confirmLabel.value = actionLabel || tr('ยืนยัน', 'Confirm')
  cancelLabel.value = options.cancelLabel || tr('ยกเลิก', 'Cancel')
  modalTone.value = options.tone || 'primary'

  return new Promise((resolve) => {
    if (pendingResolve) {
      pendingResolve(false)
    }
    pendingResolve = resolve
    nextTick(() => openDialog())
  })
}

function notify(message, options = {}) {
  declarativeMode.value = false
  modalMessage.value = message
  modalTitle.value =
    options.title || (options.tone === 'error' ? tr('เกิดข้อผิดพลาด', 'Error') : tr('แจ้งเตือน', 'Notice'))
  confirmLabel.value = options.actionLabel || tr('ตกลง', 'OK')
  cancelLabel.value = ''
  modalTone.value = options.tone || 'info'

  return new Promise((resolve) => {
    if (pendingResolve) {
      pendingResolve(false)
    }
    pendingResolve = resolve
    nextTick(() => openDialog())
  })
}

onMounted(() => {
  if (props.error || props.title) {
    declarativeMode.value = true
    modalTitle.value = props.title || (props.error ? tr('เกิดข้อผิดพลาด', 'Error') : tr('แจ้งเตือน', 'Notice'))
    modalTone.value = props.error ? 'error' : 'info'
    confirmLabel.value = tr('รับทราบ', 'OK')
    cancelLabel.value = ''
    nextTick(() => openDialog())
  }
})

onBeforeUnmount(() => {
  if (pendingResolve) {
    const resolve = pendingResolve
    pendingResolve = null
    resolve(false)
  }
})

defineExpose({ ask, notify })
</script>

<template>
  <dialog
    ref="dialogRef"
    class="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-950/55"
    @cancel.prevent="finish(false)"
    @close="isOpen = false"
    @click="onDialogClick"
  >
    <div class="p-6">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-start gap-3">
          <div
            class="mt-0.5 inline-flex size-10 shrink-0 items-center justify-center rounded-xl"
            :class="{
              'bg-red-50 text-red-600': modalTone === 'error' || modalTone === 'danger',
              'bg-emerald-50 text-primary-700': modalTone === 'primary',
              'bg-sky-50 text-sky-700': modalTone === 'info',
            }"
          >
            <AlertTriangle v-if="modalTone === 'error' || modalTone === 'danger'" class="size-5" />
            <CheckCircle2 v-else-if="modalTone === 'primary'" class="size-5" />
            <Info v-else class="size-5" />
          </div>
          <div>
            <h2 class="text-lg font-bold">{{ modalTitle }}</h2>
            <p class="mt-1.5 whitespace-pre-line text-sm text-slate-600">
              <slot>{{ modalMessage }}</slot>
            </p>
          </div>
        </div>
        <button
          type="button"
          class="cursor-pointer rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          :aria-label="tr('ปิดหน้าต่าง', 'Close dialog')"
          @click="finish(false)"
        >
          <X class="size-4" />
        </button>
      </div>

      <div class="mt-6 flex flex-wrap justify-end gap-2">
        <button
          v-if="cancelLabel"
          type="button"
          class="btn-ghost min-h-10 rounded-xl px-4 py-2 text-sm"
          @click="finish(false)"
        >
          {{ cancelLabel }}
        </button>
        <button
          type="button"
          class="min-h-10 cursor-pointer rounded-xl px-4 py-2 text-sm font-semibold text-white transition-colors"
          :class="
            modalTone === 'danger' || modalTone === 'error'
              ? 'bg-red-600 hover:bg-red-700'
              : 'bg-primary-700 hover:bg-primary-600'
          "
          @click="finish(true)"
        >
          {{ confirmLabel }}
        </button>
      </div>
    </div>
  </dialog>
</template>
