<script setup>
defineProps({
  title: {
    type: String,
    default: '',
  },
  description: {
    type: String,
    default: '',
  },
})
</script>

<template>
  <header class="workflow-header">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <div class="min-w-0">
        <h1 class="text-2xl font-bold tracking-tight sm:text-3xl">{{ title }}</h1>
        <p v-if="description" class="mt-1 max-w-3xl text-sm text-slate-600">{{ description }}</p>
      </div>
      <div v-if="$slots.default" class="flex flex-wrap items-center gap-2">
        <slot />
      </div>
    </div>
  </header>
</template>
