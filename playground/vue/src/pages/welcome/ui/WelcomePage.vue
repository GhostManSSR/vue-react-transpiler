<script setup lang="ts">
const emit = defineEmits<{
  login: []
}>()
</script>

<template>
  <main class="page-content hero">
    <section>
      <span class="eyebrow">Less noise, more momentum</span>
      <h1>Your best work starts with a little more calm.</h1>
      <p class="hero-copy">
        A thoughtfully simple space to organize your day, keep your
        priorities close, and make room for what matters.
      </p>
      <button class="button-primary" @click="emit('login')">Get started</button>
    </section>
    <aside class="hero-card">
      <span class="eyebrow">Today, at your pace</span>
      <h2>A clearer view of your day</h2>
      <p>Bring tasks, notes, and small wins together in one welcoming workspace.</p>
    </aside>
  </main>
</template>
