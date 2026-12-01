<script setup lang="ts">
const emit = defineEmits<{
  logout: []
}>()
</script>

<template>
  <main class="page-content">
    <section class="home-panel">
      <span class="eyebrow">Your workspace</span>
      <h1>Welcome home</h1>
      <p>You are signed in to your personal space. Here is a little room to get started.</p>
      <div class="feature-list">
        <div class="feature-card"><span class="feature-icon">/|\</span>Pick one priority for today</div>
        <div class="feature-card"><span class="feature-icon">/*\</span>Make a little time to focus</div>
        <div class="feature-card"><span class="feature-icon">//*\\</span>Celebrate what you finish</div>
      </div>
      <button class="button-quiet signout-home" @click="emit('logout')">Sign out</button>
    </section>
  </main>
</template>
