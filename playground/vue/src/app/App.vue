<script setup lang="ts">
import { ref, watch } from 'vue'
import LoginDialog from '../features/auth/ui/LoginDialog.vue'
import {
  authState,
  transitionAuthState,
  type AuthCommand,
} from '../entities/session/model/authState'
import HomePage from '../pages/home/ui/HomePage.vue'
import WelcomePage from '../pages/welcome/ui/WelcomePage.vue'
import Footer from '../widgets/footer/ui/Footer.vue'
import Header from '../widgets/header/ui/Header.vue'
import { currentPath, navigate } from './router'

const dialogOpen = ref(true)
const email = ref('demo@forma.app')
const password = ref('formademo')
const validationMessage = ref('')

function dispatchAuthCommand(command: AuthCommand) {
  authState.value = transitionAuthState(authState.value, command)
  dialogOpen.value = command.type === 'logout'
  navigate(command.type === 'logout' ? '/' : '/home')
}

function showLogin() {
  dialogOpen.value = true
}

function authenticate() {
  const nextState = transitionAuthState(authState.value, {
    type: 'authenticate',
    credentials: { email: email.value, password: password.value },
  })
  if (nextState !== 'authenticated') {
    validationMessage.value = 'Those demo credentials do not match. Try the details below.'
    return
  }
  authState.value = nextState
  dialogOpen.value = false
  validationMessage.value = ''
  navigate('/home')
}

function updateEmail(value: string) {
  email.value = value
  validationMessage.value = ''
}

function updatePassword(value: string) {
  password.value = value
  validationMessage.value = ''
}

const isAuthenticated = () => authState.value === 'authenticated'

watch([currentPath, authState], ([path, state]) => {
  if (path === '/home' && state === 'anonymous') {
    navigate('/')
  } else if (path === '/' && state === 'authenticated') {
    navigate('/home')
  } else if (path !== '/' && path !== '/home') {
    navigate(state === 'authenticated' ? '/home' : '/')
  }
}, { immediate: true })

const isHomeRoute = () => currentPath.value === '/home' && isAuthenticated()
</script>

<template>
  <div class="app-shell">
    <Header
      :is-authenticated="isAuthenticated()"
      @login="showLogin"
      @logout="dispatchAuthCommand({ type: 'logout' })"
    />
    <HomePage
      v-if="isHomeRoute()"
      @logout="dispatchAuthCommand({ type: 'logout' })"
    />
    <WelcomePage v-else @login="showLogin" />
    <Footer />
    <LoginDialog
      :is-open="dialogOpen && !isAuthenticated()"
      :email="email"
      :password="password"
      :validation-message="validationMessage"
      :on-email-input="updateEmail"
      :on-password-input="updatePassword"
      :on-authenticate="authenticate"
      :on-close="() => { dialogOpen = false }"
    />
  </div>
</template>
