import { compileScript, compileTemplate, parse as parseSfc } from '@vue/compiler-sfc'
import { describe, expect, it } from 'vitest'
import { convertReactToVue } from '../../src/index.js'

describe('React_to_Vue hooks', () => {
    it('converts useRef to Vue refs and recognizes template element refs', () => {
        const result = convertReactToVue(`
            import { useRef } from 'react';

            export default function Search() {
                const inputRef = useRef<HTMLInputElement>(null);
                const currentElement = inputRef.current;
                return <div><input ref={inputRef} /><button onClick={() => inputRef.current?.focus()}>Focus</button></div>;
            }
        `)
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup
        const template = parsed.descriptor.template

        expect(script?.content).toContain('const inputRef = ref<HTMLInputElement | null>(null)')
        expect(script?.content).toContain('inputRef.value')
        expect(template?.content).toContain('focus')
        expect(template?.content).toContain('<input ref="inputRef" />')
        expect(result.diagnostics).toEqual([
            expect.objectContaining({ construct: 'useRef', severity: 'warning' }),
        ])
        expect(() => compileScript(parsed.descriptor, { id: 'react-ref' })).not.toThrow()
        expect(compileTemplate({
            source: template?.content ?? '',
            filename: 'ReactRef.vue',
            id: 'react-ref',
        }).errors).toEqual([])
    })

    it('maps useContext to inject and carries a local createContext fallback', () => {
        const result = convertReactToVue(`
            import { createContext, useContext } from 'react';
            export const ThemeContext = createContext('light');

            export function ThemeLabel() {
                const theme = useContext(ThemeContext);
                return <span>{theme}</span>;
            }
        `)
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup

        expect(script?.content).toContain("import { inject } from 'vue'")
        expect(script?.content).toContain('const ThemeContext = "ThemeContext"')
        expect(script?.content).toContain('const theme = inject("ThemeContext", \'light\')')
        expect(result.diagnostics).toEqual([
            expect.objectContaining({ construct: 'useContext', severity: 'warning' }),
        ])
        expect(() => compileScript(parsed.descriptor, { id: 'react-context' })).not.toThrow()
    })

    it('inspects local custom hook state and preserves returned refs and setters', () => {
        const result = convertReactToVue(`
            import { useState } from 'react';

            function useCounter() {
                const [count, setCount] = useState(0);
                return { count, setCount };
            }

            export function Counter() {
                const { count, setCount } = useCounter();
                return <button onClick={() => setCount(count + 1)}>{count}</button>;
            }
        `)
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup
        const template = parsed.descriptor.template

        expect(script?.content).toContain('function useCounter()')
        expect(script?.content).toContain('const count = ref(0)')
        expect(script?.content).not.toContain('useState')
        expect(template?.content).toContain('count = count + 1')
        expect(template?.content).toContain('{{ count }}')
        expect(result.diagnostics).toEqual([
            expect.objectContaining({ construct: 'useCounter', severity: 'warning' }),
        ])
        expect(() => compileScript(parsed.descriptor, { id: 'custom-hook' })).not.toThrow()
        expect(compileTemplate({
            source: template?.content ?? '',
            filename: 'CustomHook.vue',
            id: 'custom-hook',
        }).errors).toEqual([])
    })

    it('resolves a supplied source body for an imported custom hook', () => {
        const result = convertReactToVue(`
            import { useCounter } from './useCounter';
            export function Counter() {
                const [count, increment] = useCounter();
                return <button onClick={increment}>{count}</button>;
            }
        `, {
            customHookSources: [`
                import { useState } from 'react';
                export function useCounter(): [number, () => void] {
                    const [count, setCount] = useState(0);
                    const increment = () => setCount((value) => value + 1);
                    return [count, increment];
                }
            `],
        })
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup

        expect(script?.content).toContain('function useCounter()')
        expect(script?.content).toContain('return [count, increment] as const')
        expect(script?.content).not.toContain("from './useCounter'")
        expect(script?.content).not.toContain('useState')
        expect(result.code).toContain('@click="increment"')
        expect(() => compileScript(parsed.descriptor, { id: 'imported-custom-hook' })).not.toThrow()
    })
})
