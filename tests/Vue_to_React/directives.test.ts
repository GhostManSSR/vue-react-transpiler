import { describe, expect, it } from 'vitest'
import { convertVueToReact } from '../../src/index.js'

describe('Vue_to_React directives', () => {
    it('converts v-bind and v-on directives to React properties and handlers', () => {
        const result = convertVueToReact(`
            <script setup lang="ts">
            defineProps<{ disabled: boolean }>();
            const save = () => console.log('saved');
            </script>
            <template>
                <button :disabled="disabled" @click="save">Save</button>
            </template>
        `, { componentName: 'SaveButton' })

        expect(result.code).toContain('disabled={disabled}')
        expect(result.code).toContain('onClick={save}')
    })

    it('converts Vue conditional templates and paired branches', () => {
        const result = convertVueToReact(`
            <script setup>
            defineProps<{ visible: boolean; busy: boolean }>();
            </script>
            <template>
                <section>
                    <template v-if="visible"><p>Visible</p></template>
                    <template v-else-if="busy"><p>Busy</p></template>
                    <template v-else><p>Hidden</p></template>
                </section>
            </template>
        `, { componentName: 'ConditionalExample' })

        expect(result.code).toContain('visible ? (')
        expect(result.code).toContain('busy ? (')
        expect(result.code).toContain('<p>Visible</p>')
        expect(result.code).toContain('<p>Busy</p>')
        expect(result.code).toContain('<p>Hidden</p>')
    })

    it('converts nested Vue components alongside conditional branches', () => {
        const result = convertVueToReact(`
            <script setup lang="ts">
            import UserCard from './UserCard.vue';
            defineProps<{ visible: boolean; user: { name: string } }>();
            </script>
            <template>
                <section>
                    <template v-if="visible"><UserCard :user="user" /></template>
                    <template v-else><span>Hidden</span></template>
                </section>
            </template>
        `, { componentName: 'UserList' })

        expect(result.code).toContain("import UserCard from './UserCard.vue'")
        expect(result.code).toContain('visible ? (')
        expect(result.code).toContain('<UserCard user={user} />')
        expect(result.code).toContain('<span>Hidden</span>')
    })

    it('reports unsupported Vue structural directives instead of dropping them', () => {
        expect(() => convertVueToReact(`
            <template><div v-for="item in items">{{ item }}</div></template>
        `)).toThrow('Unsupported Vue directive: for')
        expect(() => convertVueToReact(`
            <template><div v-else>Orphan branch</div></template>
        `)).toThrow('Vue v-else directive must follow a v-if or v-else-if branch')
    })
})
