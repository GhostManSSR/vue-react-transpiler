import { describe, expect, it } from 'vitest'
import { compileTemplate, parse as parseSfc } from '@vue/compiler-sfc'
import { convertReactToVue } from '../../src/index.js'

describe('React_to_Vue conditional rendering', () => {
    it('converts logical JSX rendering to a Vue v-if template', () => {
        const result = convertReactToVue(`
            export function Notice({ visible }: { visible: boolean }) {
                return <section>{visible && <strong>Ready</strong>}</section>;
            }
        `)

        expect(result.code).toContain('<template v-if="visible">')
        expect(result.code).toContain('<strong>Ready</strong>')
    })

    it('converts a conditional JSX element with a null branch to v-if', () => {
        const result = convertReactToVue(`
            export default async function UserProfile() {
                const error = 'Unable to load user';
                return (
                    <section>
                        {error ? <p role="alert">{error}</p> : null}
                    </section>
                );
            }
        `)
        const parsed = parseSfc(result.code)
        const template = parsed.descriptor.template?.content ?? ''

        expect(template).toContain('<template v-if="error">')
        expect(template).toContain('<p role="alert">{{ error }}</p>')
        expect(
            compileTemplate({
                source: template,
                filename: 'UserProfile.vue',
                id: 'user-profile',
            }).errors,
        ).toEqual([])
    })
})
