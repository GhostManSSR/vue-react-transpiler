<script setup lang="ts">
import Profile from './generated/Profile.vue'
import UserProfile from "./UserProfile.vue";
</script>

<template>
  <main>
    <h1>React to Vue</h1>
    <Profile name="Converted component" />
    <UserProfile :userId="1"/>
  </main>
</template>
