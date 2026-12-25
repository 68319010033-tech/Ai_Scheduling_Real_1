<script setup>
import { computed } from 'vue'
import { Check, Circle } from 'lucide-vue-next'
import { tr } from '../lib/preferences'

const props = defineProps({
  password: {
    type: String,
    default: '',
  },
  id: {
    type: String,
    default: undefined,
  },
})

const hasInput = computed(() => String(props.password || '').length > 0)

const checks = computed(() => {
  const pw = String(props.password || '')
  return [
    {
      key: 'length',
      met: pw.length >= 8,
      label: tr('อย่างน้อย 8 ตัวอักษร', '8 or more characters'),
    },
    {
      key: 'number',
      met: /\d/.test(pw),
      label: tr('มีตัวเลข (0–9)', 'A number'),
    },
    {
      key: 'symbol',
      met: /[^A-Za-z0-9\s]/.test(pw),
      label: tr('มีอักขระพิเศษ (เช่น !@#$%)', 'A symbol'),
    },
  ]
})

const strength = computed(() => {
  const pw = String(props.password || '')
  if (!pw.length) {
    return { level: 0, tone: 'idle', label: '' }
  }

  const hasLen = pw.length >= 8
  const hasNumber = /\d/.test(pw)
  const hasSymbol = /[^A-Za-z0-9\s]/.test(pw)
  const hasBonus = pw.length >= 12 || (/[a-z]/.test(pw) && /[A-Z]/.test(pw))

  let level = 1
  if (hasLen && hasNumber && hasSymbol && hasBonus) {
    level = 4
  } else if (hasLen && hasNumber && hasSymbol) {
    level = 3
  } else if ((hasLen && (hasNumber || hasSymbol)) || (hasNumber && hasSymbol)) {
    level = 2
  } else {
    level = 1
  }

  if (level === 4) {
    return { level: 4, tone: 'strong', label: tr('แข็งแรง', 'Strong') }
  }
  if (level === 3) {
    return { level: 3, tone: 'good', label: tr('ดี', 'Good') }
  }
  if (level === 2) {
    return { level: 2, tone: 'fair', label: tr('พอใช้', 'Fair') }
  }
  return { level: 1, tone: 'weak', label: tr('อ่อน', 'Weak') }
})
</script>

<template>
  <div v-if="hasInput" :id="id" class="pw-meter mt-2.5 space-y-2.5">
    <!-- 4-Segment Strength Bar + Right-Aligned Level Label -->
    <div class="pw-bar-row">
      <div class="pw-bars" aria-hidden="true">
        <span
          v-for="seg in 4"
          :key="seg"
          class="pw-seg"
          :class="seg <= strength.level ? `pw-seg-${strength.tone}` : 'pw-seg-empty'"
        />
      </div>
      <span
        v-if="strength.label"
        role="status"
        aria-live="polite"
        class="pw-label tabular-nums"
        :class="`pw-label-${strength.tone}`"
      >
        {{ strength.label }}
      </span>
    </div>

    <!-- Live Requirement Checklist -->
    <ul class="pw-rules" :aria-label="tr('คำแนะนำความปลอดภัยรหัสผ่าน', 'Password strength criteria')">
      <li
        v-for="item in checks"
        :key="item.key"
        class="pw-rule"
        :class="item.met ? 'pw-rule-met' : 'pw-rule-pending'"
      >
        <Check v-if="item.met" class="size-3.5 shrink-0 stroke-[2.5]" aria-hidden="true" />
        <Circle v-else class="ml-0.5 mr-0.5 size-2.5 shrink-0 stroke-[2.2]" aria-hidden="true" />
        <span>{{ item.label }}</span>
      </li>
    </ul>
  </div>
</template>

<!-- Single unscoped style block scoped under .pw-meter (prevents dual-style HMR drift & AGENTS.md Rule 1) -->
<style>
.pw-meter .pw-bar-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.pw-meter .pw-bars {
  display: grid;
  flex: 1 1 0%;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.pw-meter .pw-seg {
  display: block;
  height: 6px;
  border-radius: 9999px;
  transition: background-color 0.2s ease;
}

.pw-meter .pw-seg-empty {
  background-color: #cbd5e1;
}

.pw-meter .pw-seg-weak {
  background-color: #e11d48;
}

.pw-meter .pw-seg-fair {
  background-color: #d97706;
}

.pw-meter .pw-seg-good {
  background-color: #0d9488;
}

.pw-meter .pw-seg-strong {
  background-color: #047857;
}

.pw-meter .pw-label {
  min-width: 52px;
  text-align: right;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.25;
}

/* Light mode text labels (>= 4.5:1 contrast on #ffffff) */
.pw-meter .pw-label-weak {
  color: #be123c;
}

.pw-meter .pw-label-fair {
  color: #b45309;
}

.pw-meter .pw-label-good {
  color: #0f766e;
}

.pw-meter .pw-label-strong {
  color: #047857;
}

.pw-meter .pw-rules {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
  line-height: 1.4;
}

.pw-meter .pw-rule {
  display: flex;
  align-items: center;
  gap: 8px;
  transition: color 0.15s ease;
}

.pw-meter .pw-rule-pending {
  color: #64748b;
}

.pw-meter .pw-rule-met {
  color: #0f172a;
  font-weight: 500;
}

/* Dark mode overrides */
:root[data-theme="dark"] .pw-meter .pw-seg-empty {
  background-color: #2c403a;
}

:root[data-theme="dark"] .pw-meter .pw-seg-weak {
  background-color: #fb7185;
}

:root[data-theme="dark"] .pw-meter .pw-seg-fair {
  background-color: #fbbf24;
}

:root[data-theme="dark"] .pw-meter .pw-seg-good {
  background-color: #2dd4bf;
}

:root[data-theme="dark"] .pw-meter .pw-seg-strong {
  background-color: #34d399;
}

/* Dark mode text labels (>= 7:1 contrast on #0d1714) */
:root[data-theme="dark"] .pw-meter .pw-label-weak {
  color: #fda4af;
}

:root[data-theme="dark"] .pw-meter .pw-label-fair {
  color: #fcd34d;
}

:root[data-theme="dark"] .pw-meter .pw-label-good {
  color: #5eead4;
}

:root[data-theme="dark"] .pw-meter .pw-label-strong {
  color: #6ee7b7;
}

:root[data-theme="dark"] .pw-meter .pw-rule-pending {
  color: #94a3b8;
}

:root[data-theme="dark"] .pw-meter .pw-rule-met {
  color: #f8fafc;
}
</style>
