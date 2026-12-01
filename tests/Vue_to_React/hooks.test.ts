import { describe, expect, it } from 'vitest'
import { convertVueToReact } from '../../src/index.js'

describe('Vue_to_React hooks', () => {
    it('translates a local composable body into a React custom hook', () => {
        const result = convertVueToReact(`
            <script setup lang="ts">
            import { ref } from 'vue';

            function useCounter() {
                const count = ref(0);
                const increment = () => {
                    count.value++;
                };
                return { count, increment };
            }

            const { count, increment } = useCounter();
            </script>
            <template>
                <button @click="increment">{{ count }}</button>
            </template>
        `, { componentName: 'Counter' })

        expect(result.code).toContain('function useCounter()')
        expect(result.code).toContain('React.useState(0)')
        expect(result.code).toContain('setCount(current => current + 1)')
        expect(result.code).toContain('} = useCounter()')
        expect(result.diagnostics).toEqual(expect.arrayContaining([
            expect.objectContaining({
                componentName: 'Counter',
                construct: 'useCounter',
                severity: 'warning',
            }),
        ]))
    })

    it('translates arrow-function composables as React custom hooks', () => {
        const result = convertVueToReact(`
            <script setup>
            import { ref } from 'vue';
            const useCounter = () => {
                const count = ref(0);
                return count;
            };
            const count = useCounter();
            </script>
            <template><span>{{ count }}</span></template>
        `, { componentName: 'Counter' })

        expect(result.code).toContain('const useCounter = () =>')
        expect(result.code).toContain('React.useState(0)')
        expect(result.code).toContain('const count = useCounter()')
    })

    it('inspects a supplied source body for imported Vue composables', () => {
        const result = convertVueToReact(`
            <script setup>
            import { useCounter } from './useCounter';
            const count = useCounter();
            </script>
            <template><span>{{ count }}</span></template>
        `, {
            componentName: 'Counter',
            customComposableSources: [`
                import { ref } from 'vue';
                export function useCounter() {
                    const count = ref(0);
                    return count;
                }
            `],
        })

        expect(result.code).toContain('function useCounter()')
        expect(result.code).toContain('React.useState(0)')
        expect(result.code).toContain('const count = useCounter()')
        expect(result.code).not.toContain("from './useCounter'")
        expect(result.diagnostics).toEqual(expect.arrayContaining([
            expect.objectContaining({
                componentName: 'Counter',
                construct: 'useCounter',
                severity: 'warning',
            }),
        ]))
    })

    it('translates a watcher registered on mount and returns its cleanup', () => {
        const result = convertVueToReact(`
            <script setup>
            import { watch, onMounted } from 'vue';
            const userId = defineProps<{ userId: number }>().userId;
            onMounted(() => {
                watch(
                    () => userId,
                    (_next, _previous, onCleanup) => {
                        const controller = new AbortController();
                        fetch('/api/users/' + userId, { signal: controller.signal });
                        onCleanup(() => controller.abort());
                    },
                    { immediate: true },
                );
            });
            </script>
            <template><span>{{ userId }}</span></template>
        `, { componentName: 'Profile' })

        expect(result.code).toContain('React.useEffect')
        expect(result.code).toContain('return () => controller.abort()')
        expect(result.code).not.toContain('watch(')
        expect(result.code).not.toContain('onCleanup')
        expect(result.diagnostics).toEqual(expect.arrayContaining([
            expect.objectContaining({
                componentName: 'Profile',
                construct: 'watch',
                severity: 'warning',
            }),
        ]))
    })

    it('warns that Vue watch scheduling and observation differ from React effects', () => {
        const result = convertVueToReact(`
            <script setup>
            import { ref, watch } from 'vue';
            const count = ref(0);
            watch(count, () => {
                console.log(count.value);
            }, { flush: 'sync', deep: true });
            </script>
            <template><button @click="count++">{{ count }}</button></template>
        `, { componentName: 'WatchExample' })

        expect(result.code).toContain('React.useEffect')
        expect(result.diagnostics).toEqual(expect.arrayContaining([
            expect.objectContaining({
                componentName: 'WatchExample',
                construct: 'watch',
                severity: 'warning',
            }),
        ]))
    })

    it('rejects watch callbacks that consume Vue old or new values', () => {
        expect(() => convertVueToReact(`
            <script setup>
            import { ref, watch } from 'vue';
            const count = ref(0);
            watch(count, (next, previous) => console.log(next, previous));
            </script>
            <template><div>{{ count }}</div></template>
        `)).toThrow('React effects cannot preserve Vue new/old callback values')
    })
})
