# vue-react-transpiler
A bidirectional AST-based transpiler between Vue and React

## Converter modules

The two conversion directions live independently under `src/convertors`:

- `react-to-vue/` handles component/prop extraction, JSX expressions and templates, plus `useState`, `useEffect`, `useRef`, `useContext`, and local custom-hook transforms.
- `vue-to-react/` handles Vue SFC scripts, props, templates and expressions, with composable transforms under `composables/`.

React custom hooks declared in the component source are translated as Vue setup composables; the CLI also resolves local named custom-hook imports so it can inspect their bodies. Programmatic callers can pass imported hook source text through `ReactToVueOptions.customHookSources`. Hook return values must expose reactive state directly (for example, in an object or tuple); computed return expressions require an explicit Vue `computed()`.

Vue `<script setup>` local `useX` function declarations and arrow functions are inspected and emitted as React custom hooks. The converter translates supported state and effect constructs inside these bodies; unknown imported composables and unsupported framework APIs still require manual migration.

`useRef` is represented by Vue `ref()` and element refs become Vue template refs. Since Vue refs are reactive while React refs do not trigger renders, this conversion reports a warning. `useContext` is mapped to `inject()` using the context variable name as a string key; the corresponding React provider must be migrated to `provide()` with the same key, so this also reports a warning.

React `useEffect` callbacks with dependencies are emitted as a `watch` created on mount; Vue's watcher cleanup handles dependency changes and unmounts without generated cleanup variables or runner functions. Mount-only effects still use lifecycle hooks. Effects without dependencies use `watchEffect` and report the React/Vue tracking difference.

Vue-to-React currently translates `ref`, object-literal `reactive`, synchronous `computed`, basic `watch`/`watchEffect`, `onMounted`, `onUpdated`, `onUnmounted`, `onBeforeUnmount`, and `nextTick`. Template `v-if`/`v-else-if`/`v-else` branches (including `<template>` wrappers) become React conditional expressions, and nested component tags are preserved as JSX components. Optional chaining emitted as a compatibility IIFE by earlier converter versions is restored to native `?.` syntax. Compatible generated `onMounted` + `watch` + `onUnmounted` effect groups are consolidated into a single React effect; other lifecycle callbacks without return statements are inlined to avoid no-op IIFEs.

The converter rejects forms whose behavior it cannot preserve safely, including nested reactive-object mutations, `computed` writes, async effect callbacks, watch callbacks that need old/new values, and `onBeforeMount`. Vue `watch` is converted to a React effect with a warning because flush timing, deep observation, and callback scheduling differ. `computed` is recalculated on each React render; `watchEffect` can rerun after unrelated renders. Those differences, along with `nextTick`, `onMounted`, and `onUnmounted` scheduling, are reported as diagnostics.

Async React function components with top-level `await` can be converted to Vue `<script setup>` async setup components. Vue `<script setup>` with top-level `await` can be converted to an async React Server Component. Async server components must not use React hooks or Vue composables, and the React output must run in a framework with Server Component support. Streaming, Suspense boundaries, framework-specific data loading, and server actions are not translated. React `'use client'` boundaries generate a warning because Vue has no matching module directive; `'use server'` action modules are rejected.

Tests are grouped by direction under `tests/React_to_Vue/` and `tests/Vue_to_React/`, with focused files for hooks, directives, and conditional rendering.

Run the local support matrix in WSL with the instructions in [tools/compatibility-matrix/README.md](./tools/compatibility-matrix/README.md).

## Live conversion playgrounds

The `playground/react` and `playground/vue` workspaces are styled authentication applications organized by FSD layers (`app`, `pages`, `widgets`, `features`, `entities`). Both apps have a header, footer, welcome page, sign-in dialog, and protected `/home` route.

The modal is migrated and rendered in the opposite framework in each app:

- `playground/vue/src/features/auth/ui/AuthDialog.vue` is converted to React and used by the React app.
- `playground/react/src/features/auth/ui/LoginDialog.tsx` is converted to Vue and used by the Vue app.

This is a local demo, not production authentication: use `demo@forma.app` / `formademo`. The `authenticate` command validates those credentials and navigates to `/home`; signing out dispatches `logout` and returns to `/`. A small state machine and command objects keep auth behavior separate from framework-specific pages and make the flow easy to migrate.

Run `npm install` once, then use:

```sh
npm run playground:convert
npm run playground:build
npm run playground:test
```

`playground:test` regenerates both converted dialogs, type-checks the generated code with TypeScript and `vue-tsc`, then builds both apps with their real framework compilers. To interact with them in a browser, start each command in a separate terminal:

```sh
npm run dev --workspace @vue-react-transpiler/react-playground -- --port 4173
npm run dev --workspace @vue-react-transpiler/vue-playground -- --port 4174
```

Open `http://localhost:4173` or `http://localhost:4174`, sign in with the demo button, and verify navigation to `/home`.

## CI and releases

GitHub Actions runs the `lint`, `build`, and `test` jobs in sequence on pushes to
any branch and on pull requests. A `v*` tag also runs that pipeline; publishing
to npm is skipped unless the tagged commit is reachable from `main`. The tag is
the release-version source of truth: for example, `v1.0.2` publishes package
version `1.0.2`, with the package metadata synchronized in the release job.
Configure the repository's `NPM_TOKEN` secret to enable npm publishing.