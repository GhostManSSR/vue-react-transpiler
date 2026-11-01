<script setup lang="ts">
interface HeaderProps {
  isAuthenticated: boolean
}

defineProps<HeaderProps>()
const emit = defineEmits<{
  login: []
  logout: []
}>()
</script>

<template>
  <header class="site-header">
    <a class="brand" href="/" aria-label="Forma home">
      <span class="brand-mark">f</span>
      forma
    </a>
    <div class="header-actions">
      <span class="header-caption">A calmer way to get things done</span>
      <button
        v-if="isAuthenticated"
        class="button-quiet"
        @click="emit('logout')"
      >
        Sign out
      </button>
      <button v-else class="button-primary" @click="emit('login')">
        Sign in
      </button>
    </div>
  </header>
</template>
