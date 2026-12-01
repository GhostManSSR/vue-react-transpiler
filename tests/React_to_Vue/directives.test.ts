import { describe, expect, it } from 'vitest'
import { convertReactToVue } from '../../src/index.js'

describe('React_to_Vue directives', () => {
    it('converts JSX event handlers and bound attributes to Vue directives', () => {
        const result = convertReactToVue(`
            export function Action({ disabled, onSave }: {
                disabled: boolean;
                onSave: () => void;
            }) {
                return <button disabled={disabled} onClick={onSave}>Save</button>;
            }
        `)

        expect(result.code).toContain(':disabled="disabled"')
        expect(result.code).toContain('@click="onSave"')
    })
})
