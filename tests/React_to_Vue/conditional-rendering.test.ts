import { describe, expect, it } from 'vitest'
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
})
