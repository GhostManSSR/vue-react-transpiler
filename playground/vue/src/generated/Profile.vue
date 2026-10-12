<script setup lang="ts">
import { ref } from 'vue';

interface ProfileProps {
  name: string;
}

const {
  name
} = defineProps<ProfileProps>();

const visits = ref(0);
</script>

<template>
  <section><p>Hello {{ name }}</p><button @click="() => visits = visits + 1">Visits: {{ visits }}</button></section>
</template>
