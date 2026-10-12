# vue-react-transpiler
A bidirectional AST-based transpiler between Vue and React

## Converter modules

The two conversion directions live independently under `src/convertors`:

- `react-to-vue/` handles component/prop extraction, JSX expressions and templates, plus dedicated `useState` and `useEffect` hook transforms.
- `vue-to-react/` handles Vue SFC scripts, props, templates and expressions, with composable transforms under `composables/`.

Vue-to-React currently translates `ref`, object-literal `reactive`, synchronous `computed`, basic `watch`/`watchEffect`, `onMounted`, `onUpdated`, `onUnmounted`, `onBeforeUnmount`, and `nextTick`.

The converter rejects forms whose behavior it cannot preserve safely, including nested reactive-object mutations, `computed` writes, async effect callbacks, watch options (`immediate`/`deep`), watch callbacks that need old/new values, and `onBeforeMount`. `computed` is recalculated on each React render; `watchEffect` can rerun after unrelated renders. Those differences, along with `nextTick`, `onMounted`, and `onUnmounted` scheduling, are reported as diagnostics.

## Live conversion playgrounds

The `playground/react` and `playground/vue` workspaces are small Vite applications that render components converted in each direction:

- `playground/vue/src/UserProfile.vue` is converted to React and rendered by the React app.
- `playground/react/src/Profile.tsx` is converted to Vue and rendered by the Vue app.

Run `npm install` once, then use:

```sh
npm run playground:convert
npm run playground:build
npm run playground:test
```

`playground:test` regenerates both converted components and builds both apps with their real framework compilers. To interact with them in a browser, start each command in a separate terminal:

```sh
npm run dev --workspace @vue-react-transpiler/react-playground -- --port 4173
npm run dev --workspace @vue-react-transpiler/vue-playground -- --port 4174
```