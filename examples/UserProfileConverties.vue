<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';

interface User {
  id: number;
  name: string;
}

interface UserProfileProps {
  userId: number;
  onLoaded?: (user: User) => void;
}

const { userId, onLoaded } = defineProps<UserProfileProps>();

const user = ref<User | null>(null);

const loading = ref(false);

const error = ref<string | null>(null);

const loadUser = async (signal: AbortSignal) => {
  loading.value = true;
  error.value = null;
  try {
    const response = await fetch(`/api/users/${userId}`, {
      signal
    });
    if (!response.ok) {
      throw new Error("Unable to load user");
    }
    const nextUser = (await response.json()) as User;
    user.value = nextUser;
    onLoaded?.(nextUser);
  } catch (cause) {
    if (!signal.aborted) {
      error.value = cause instanceof Error ? cause.message : String(cause);
    }
  } finally {
    if (!signal.aborted) {
      loading.value = false;
    }
  }
};

onMounted(() => {
  watch(
    () => [userId, onLoaded],
    (_value, _oldValue, onCleanup) => {
      const controller = new AbortController();
      void loadUser(controller.signal);
      onCleanup(() => {
        controller.abort();
      });
    },
    { immediate: true, flush: 'post' },
  );
});

const handleClear = () => {
  user.value = null;
  error.value = null;
};
</script>

<template>
  <section>
    <p>{{ loading ? "Loading..." : user?.name ?? "User not found" }}</p>
    <template v-if="error">
      <p role="alert">{{ error }}</p>
    </template>
    <button type="button" :disabled="loading" @click="handleClear">Clear</button>
  </section>
</template>
