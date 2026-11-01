import { describe, expect, it } from 'vitest'
import { convertVueToReact } from '../../src/index.js'

describe('Vue_to_React hooks', () => {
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
