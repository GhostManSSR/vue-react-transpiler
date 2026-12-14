import {
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
    compileScript,
    compileTemplate,
    parse as parseSfc,
} from '@vue/compiler-sfc'
import { parse as parseBabel } from '@babel/parser'
import { afterAll, describe, expect, it } from 'vitest'
import {convertReactToVue, convertVueToReact, ReactToVueConversionError} from '../../src/index.js'

const testComponentsDirectory = mkdtempSync(
    join(tmpdir(), 'vue-react-transpiler-test-components-'),
)

afterAll(() => {
    rmSync(testComponentsDirectory, { recursive: true, force: true })
})

function createTestComponent(fileName: string, source: string): string {
    const filePath = join(testComponentsDirectory, fileName)
    writeFileSync(filePath, source)
    return readFileSync(filePath, 'utf8')
}

describe('convertVueToReact', () => {
    it('converts Vue top-level await into an async React Server Component', () => {
        const result = convertVueToReact(`
            <script setup lang="ts">
            const user = await loadUser('ada');
            </script>
            <template><article><h1>{{ user.name }}</h1></article></template>
        `, { componentName: 'UserCard' })

        expect(result.code).toContain('export default async function UserCard({')
        expect(result.code).toContain("const user = await loadUser('ada');")
        expect(result.code).toContain('<h1>{user.name}</h1>')
        expect(() => parseBabel(result.code, {
            sourceType: 'module',
            plugins: ['typescript', 'jsx'],
        })).not.toThrow()
    })

    it('rejects Vue composables in components with top-level await', () => {
        expect(() => convertVueToReact(`
            <script setup lang="ts">
            import { ref } from 'vue';
            const user = await loadUser();
            const count = ref(0);
            </script>
            <template><article>{{ user.name }} {{ count }}</article></template>
        `)).toThrow('Vue composables cannot be represented inside a React Server Component')
    })

    it('simplifies optional-chain IIFEs emitted by earlier converter versions', () => {
        const result = convertVueToReact(`
            <script setup lang="ts">
            const user = ref<{ name: string } | null>(null);
            const onLoaded = defineProps<{ onLoaded?: (name: string) => void }>().onLoaded;
            const name = (_opt => _opt == null ? undefined : _opt.name)(user);
            const notify = (_fn => _fn == null ? undefined : _fn('loaded'))(onLoaded);
            </script>
            <template><div>{{ name }}</div></template>
        `, { componentName: 'OptionalChainExample' })

        expect(result.code).toContain('user?.name')
        expect(result.code).toContain("onLoaded?.('loaded')")
        expect(result.code).not.toContain('_opt =>')
        expect(result.code).not.toContain('_fn =>')
    })

    it('converts a UserProfile Vue component with typed props and a watch source', () => {
        const vueSource = createTestComponent('UserProfile.vue', `
<script setup lang="ts">
import { ref, watch, onMounted, onUnmounted } from 'vue';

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

const __runEffect0 = () => {
  const controller = new AbortController();
  const loadUser = async () => {
    loading.value = true;
    error.value = null;
    try {
      const response = await fetch(\`/api/users/\${userId}\`, {
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error('Unable to load user');
      }
      const nextUser: User = await response.json();
      user.value = nextUser;
      onLoaded?.(nextUser);
    } catch (cause) {
      if (!controller.signal.aborted) {
        error.value = cause instanceof Error ? cause.message : String(cause);
      }
    } finally {
      if (!controller.signal.aborted) {
        loading.value = false;
      }
    }
  };
  void loadUser();
  return () => {
    controller.abort();
  };
};

let __cleanupEffect0: (() => void) | undefined;
onMounted(() => { __cleanupEffect0 = __runEffect0(); });
watch(() => [userId, onLoaded], () => {
  __cleanupEffect0?.();
  __cleanupEffect0 = __runEffect0();
}, { flush: 'post' });
onUnmounted(() => { __cleanupEffect0?.(); });
</script>

<template>
  <section><p>{{ loading ? 'Loading...' : user?.name ?? 'User not found' }}</p><p>{{ error }}</p><button :disabled="loading" @click="() => user = null">Clear</button></section>
</template>
`)
        const result = convertVueToReact(vueSource, {
            componentName: 'UserProfile',
        })

        expect(result.props.map((prop) => prop.name)).toEqual([
            'userId',
            'onLoaded',
        ])
        expect(result.code).toContain('userId: number;')
        expect(result.code).toContain('onLoaded?: (user: User) => void;')
        expect(result.code).toContain('React.useEffect')
        expect(result.code).toContain('React.useState<User | null>(null)')
        expect(result.code).toContain('React.useState<string | null>(null)')
        expect(result.code).toContain('export interface User {')
        expect(result.code).toContain('export interface UserProfileProps {')
        expect(result.code).toContain(
            'export default function UserProfile({',
        )
        expect(result.code.match(/interface UserProfileProps \{/g)).toHaveLength(1)
        expect(result.code).not.toContain('React.FC')
        expect(result.code).not.toContain("from 'vue'")
        expect(result.code).not.toContain('.value')
        expect(result.code).toContain('onLoaded?.(nextUser)')
        expect(result.code).toContain('user?.name')
        expect(result.code).not.toContain('_fn =>')
        expect(result.code).not.toContain('_opt =>')
        expect(result.code).toContain('return (\n    <section>\n      <p>')
        expect(result.code).not.toContain('__runEffect0')
        expect(result.code).not.toContain('__cleanupEffect0')
        expect(result.code).not.toContain('__watchReady0')
        expect(result.code).not.toContain('queueMicrotask')
        expect(result.code).toContain(
            'React.useEffect(() => {\n    const controller = new AbortController();',
        )
        expect(result.code).toContain('}, [userId, onLoaded]);')
        expect(result.code.match(/React\.useEffect/g)).toHaveLength(1)
        expect(() => parseBabel(result.code, {
            sourceType: 'module',
            plugins: ['typescript', 'jsx'],
        })).not.toThrow()
    })

    it('converts props, emit and template into React TSX', () => {
        const vueSource = `
        <script setup lang="ts">
        defineProps<{
          msg: string
          disabled: boolean
          type: 'button' | 'submit' | 'reset' | undefined
        }>()
        
        const emit = defineEmits<{
          (event: 'click'): void
        }>()
        </script>
        
        <template>
          <button
            :type="type"
            :disabled="disabled"
            @click="emit('click')"
          >
            {{ msg }}
          </button>
        </template>
        `

        const result = convertVueToReact(vueSource, {
            componentName: 'Button',
        })

        expect(result.componentName).toBe('Button')
        expect(result.emits).toEqual(['click'])
        expect(result.props.map((prop) => prop.name)).toEqual([
            'msg',
            'disabled',
            'type',
        ])

        expect(result.code).toContain(
            'export interface ButtonProps',
        )

        expect(result.code).toContain(
            'onClick?: () => void;',
        )

        expect(result.code).toContain(
            'type={type}',
        )

        expect(result.code).toContain(
            'disabled={disabled}',
        )

        expect(result.code).toContain(
            'onClick={() => onClick?.()}',
        )

        expect(result.code).toContain('{msg}')
    })

    it('maps Vue HTML attributes to React DOM property names', () => {
        const result = convertVueToReact(`
            <script setup lang="ts">
            const isActive = true;
            const tabIndex = 0;
            </script>
            <template>
                <div>
                    <label class="field-label" for="email">Email</label>
                    <input readonly :tabindex="tabIndex" :class="{ active: isActive }" />
                </div>
            </template>
        `, { componentName: 'AttributeExample' })

        expect(result.code).toContain('className="field-label"')
        expect(result.code).toContain('htmlFor="email"')
        expect(result.code).toContain('readOnly')
        expect(result.code).toContain('tabIndex={tabIndex}')
        expect(result.code).toContain('className={{')
        expect(() => parseBabel(result.code, {
            sourceType: 'module',
            plugins: ['typescript', 'jsx'],
        })).not.toThrow()
    })

    it('throws if template does not exist', () => {
        expect(() =>
            convertVueToReact(`
                <script setup lang="ts">
                defineProps<{ msg: string }>()
                </script>
            `),
        ).toThrow(
            'Vue SFC must contain a <template> block',
        )
    })

    it('converts common Vue composables into React hooks', () => {
        const result = convertVueToReact(`
            <script setup lang="ts">
            import {
                ref,
                reactive,
                computed,
                watch,
                watchEffect,
                onMounted,
                onUnmounted,
                nextTick,
            } from 'vue';

            const count = ref(0);
            const total = computed(() => count.value * 2);
            const profile = reactive({ name: 'Ada' });
            watch(count, () => {
                profile.name = String(count.value);
            });
            watchEffect(() => {
                console.log(total.value);
            });
            onMounted(() => {
                console.log('mounted');
            });
            onUnmounted(() => {
                console.log('unmounted');
            });
            const tick = nextTick();
            </script>

            <template>
                <main>
                    <button @click="count++">{{ count }}</button>
                    <output>{{ total }}</output>
                    <span>{{ profile.name }}</span>
                </main>
            </template>
        `, { componentName: 'ComposableExample' })

        expect(result.code).toContain('React.useState(0)')
        expect(result.code).toContain('React.useMemo')
        expect(result.code).toContain('React.useRef(false)')
        expect(result.code).toContain('React.useEffect')
        expect(result.code).toContain('Promise.resolve()')
        expect(result.code).toContain('setCount(current => current + 1)')
        expect(result.code).toContain('name: String(count)')
        expect(result.code).not.toContain("from 'vue'")
        expect(result.code).not.toContain('.value')
        expect(result.diagnostics).toEqual(expect.arrayContaining([
            expect.objectContaining({
                componentName: 'ComposableExample',
                construct: 'nextTick',
                severity: 'warning',
            }),
            expect.objectContaining({
                componentName: 'ComposableExample',
                construct: 'computed',
                severity: 'warning',
            }),
            expect.objectContaining({
                componentName: 'ComposableExample',
                construct: 'onUnmounted',
                severity: 'warning',
            }),
        ]))
        expect(() => parseBabel(result.code, {
            sourceType: 'module',
            plugins: ['typescript', 'jsx'],
        })).not.toThrow()
    })

    it('converts script emit calls to React callback props', () => {
        const result = convertVueToReact(`
            <script setup lang="ts">
            const emit = defineEmits<{
                (event: 'save'): void
            }>();
            function save() {
                emit('save');
            }
            </script>
            <template><button @click="save()">Save</button></template>
        `, { componentName: 'SaveButton' })

        expect(result.code).toContain('onSave?: () => void;')
        expect(result.code).toContain('onSave?.()')
        expect(result.code).toContain('onClick={() => save()}')
        expect(() => parseBabel(result.code, {
            sourceType: 'module',
            plugins: ['typescript', 'jsx'],
        })).not.toThrow()
    })

    it('rejects Vue composable behavior that cannot be preserved safely', () => {
        const immediateWatchResult = convertVueToReact(`
            <script setup>
            import { ref, watch } from 'vue';
        
            const count = ref(0);
        
            watch(count, () => {}, { immediate: true });
            </script>
        
            <template>
                <div>{{ count }}</div>
            </template>
        `)

        expect(immediateWatchResult.code).toContain('React.useEffect')
        expect(immediateWatchResult.code).not.toContain('React.useRef(false)')

        expect(() => convertVueToReact(`
            <script setup>
            import { watchEffect } from 'vue';
            watchEffect(async () => {
                await loadData();
            });
            </script>
            <template><div /></template>
        `)).toThrow('async callbacks cannot be represented by a React effect safely')

        expect(() => convertVueToReact(`
            <script setup>
            import { reactive } from 'vue';
            const state = reactive({ nested: { count: 0 } });
            state.nested.count++;
            </script>
            <template><div /></template>
        `)).toThrow('nested reactive mutations are not supported')

        expect(() => convertVueToReact(`
            <script setup>
            import { onBeforeMount } from 'vue';
            onBeforeMount(() => {});
            </script>
            <template><div /></template>
        `)).toThrow('React has no equivalent that runs before the first DOM commit')

        const asyncServerComponent = convertVueToReact(`
            <script setup>
            await loadData();
            </script>
            <template><div /></template>
        `)
        expect(asyncServerComponent.code).toContain('async function')
        expect(asyncServerComponent.code).toContain('await loadData()')
    })
})
