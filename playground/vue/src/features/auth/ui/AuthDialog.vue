<script setup lang="ts">
interface AuthDialogProps {
  isOpen: boolean
  email: string
  password: string
  validationMessage: string
  onEmailInput: (value: string) => void
  onPasswordInput: (value: string) => void
  onAuthenticate: () => void
  onClose: () => void
}

const {
  isOpen,
  email,
  password,
  validationMessage,
  onEmailInput,
  onPasswordInput,
  onAuthenticate,
  onClose,
} = defineProps<AuthDialogProps>()
</script>

<template>
  <div
    class="modal-backdrop"
    :style="{ display: isOpen ? 'grid' : 'none' }"
    role="presentation"
  >
    <section
      class="auth-dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="login-title"
    >
      <button
        class="modal-close"
        type="button"
        aria-label="Close sign in"
        @click="onClose"
      >
        ×
      </button>
      <div class="dialog-mark">✦</div>
      <span class="eyebrow">Welcome to forma</span>
      <h2 id="login-title">Sign in to your space</h2>
      <p class="dialog-description">
        Your plans, notes, and next big idea are waiting.
      </p>
      <label class="field-label" for="login-email">Email address</label>
      <input
        class="field-input"
        id="login-email"
        type="email"
        autocomplete="username"
        :value="email"
        @input="event => onEmailInput((event.target as HTMLInputElement).value)"
      />
      <label class="field-label" for="login-password">Password</label>
      <input
        class="field-input"
        id="login-password"
        type="password"
        autocomplete="current-password"
        :value="password"
        @input="event => onPasswordInput((event.target as HTMLInputElement).value)"
      />
      <p
        class="auth-error"
        role="alert"
        :style="{ display: validationMessage ? 'block' : 'none' }"
      >
        {{ validationMessage }}
      </p>
      <button
        class="button-primary dialog-submit"
        type="button"
        @click="onAuthenticate"
      >
        Sign in
      </button>
      <p class="demo-hint">Demo: demo@forma.app · formademo</p>
    </section>
  </div>
</template>
