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

describe('convertReactToVue', () => {
    it('converts async Server Components into Vue async setup components', () => {
        const result = convertReactToVue(`
            export default async function UserCard({ userId }: { userId: string }) {
                const user = await loadUser(userId);
                return <article><h1>{user.name}</h1></article>;
            }
        `)
        const parsed = parseSfc(result.code)

        expect(parsed.errors).toEqual([])
        expect(parsed.descriptor.scriptSetup?.content).toContain(
            'const user = await loadUser(userId);',
        )
        expect(parsed.descriptor.template?.content).toContain('{{ user.name }}')
        expect(() =>
            compileScript(parsed.descriptor, { id: 'user-card' }),
        ).not.toThrow()
    })

    it('preserves try/catch error handling in async Server Components', () => {
        const result = convertReactToVue(`
            interface User {
                name: string;
            }

            async function fetchUser(): Promise<User> {
                const response = await fetch('/api/user');
                if (!response.ok) throw new Error('Unable to load user');
                return response.json();
            }

            export default async function UserProfile() {
                let user: User | null = null;
                let error: string | null = null;
                try {
                    user = await fetchUser();
                } catch (cause) {
                    error = cause instanceof Error ? cause.message : String(cause);
                }
                return (
                    <section>
                        <p>{user?.name ?? 'User not found'}</p>
                        {error ? <p role="alert">{error}</p> : null}
                    </section>
                );
            }
        `)
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup

        expect(parsed.errors).toEqual([])
        expect(script?.content).toContain('try {')
        expect(script?.content).toContain('user = await fetchUser();')
        expect(script?.content).toContain('} catch (cause) {')
        expect(script?.content).toContain('error = cause instanceof Error')
        expect(parsed.descriptor.template?.content).toContain(
            '{{ user?.name ?? \'User not found\' }}',
        )
        expect(() =>
            compileScript(parsed.descriptor, { id: 'user-profile' }),
        ).not.toThrow()
    })

    it('rejects client hooks inside async Server Components', () => {
        expect(() => convertReactToVue(`
            import { useState } from 'react';
            export default async function UserCard() {
                const [count] = useState(0);
                const user = await loadUser();
                return <article>{count}{user.name}</article>;
            }
        `)).toThrow('React Server Components cannot use client hooks or custom hooks')
    })

    it('reports the client boundary and rejects server-action modules', () => {
        const clientResult = convertReactToVue(`
            'use client';
            export default function ClientCard() {
                return <article>Client</article>;
            }
        `)
        expect(clientResult.diagnostics).toEqual(expect.arrayContaining([
            expect.objectContaining({
                construct: "'use client'",
                severity: 'warning',
            }),
        ]))

        expect(() => convertReactToVue(`
            'use server';
            export default async function action() {
                return <article />;
            }
        `)).toThrow('Server action modules are not React component modules')
    })

    it('maps React DOM property names back to Vue HTML attributes', () => {
        const result = convertReactToVue(`
            export default function Fields() {
                return (
                    <div className="field">
                        <label htmlFor="email">Email</label>
                        <input readOnly tabIndex={0} maxLength={80} />
                    </div>
                );
            }
        `)
        const parsed = parseSfc(result.code)

        expect(parsed.errors).toEqual([])
        expect(parsed.descriptor.template?.content).toContain('class="field"')
        expect(parsed.descriptor.template?.content).toContain('for="email"')
        expect(parsed.descriptor.template?.content).toContain('readonly')
        expect(parsed.descriptor.template?.content).toContain('tabindex="0"')
        expect(parsed.descriptor.template?.content).toContain('maxlength="80"')
    })

    it('converts a default-exported function component without retaining its React body in the Vue script', () => {
        const result = convertReactToVue(`
            import { useState } from 'react';

            interface CounterProps {
                label: string;
            }

            export default function Counter({ label }: CounterProps) {
                const [count, setCount] = useState(0);
                return (
                    <section>
                        <p>{label}: {count}</p>
                        <button onClick={() => setCount(count + 1)}>Increment</button>
                    </section>
                );
            }
        `)
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup
        const template = parsed.descriptor.template

        expect(result.componentName).toBe('Counter')
        expect(parsed.errors).toEqual([])
        expect(script?.content).toContain('const count = ref(0);')
        expect(script?.content).not.toContain('export default function Counter')
        expect(script?.content).not.toContain('useState')
        expect(template?.content).toContain(
            '<button @click="() => count = count + 1">Increment</button>',
        )
        expect(() =>
            compileScript(parsed.descriptor, { id: 'counter' }),
        ).not.toThrow()
        expect(
            compileTemplate({
                source: template?.content ?? '',
                filename: 'Counter.vue',
                id: 'counter',
            }).errors,
        ).toEqual([])
    })

    it('converts a Button TSX component into a Vue single-file component', () => {
        const reactSource = createTestComponent('Button.tsx', `
interface ComponentProps {
  msg: string;
  disabled: boolean;
  type: 'button' | 'submit' | 'reset' | undefined;
  onClick?: () => void;
}

export const Component: React.FC<ComponentProps> = (props: ComponentProps) => {
  const { msg, disabled, type, onClick } = props;
  return <button type={type} disabled={disabled} onClick={() => onClick?.()}>{msg}</button>;
};
`)

        const result = convertReactToVue(reactSource, {
            componentName: 'Button',
        })
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup
        const template = parsed.descriptor.template

        expect(script).toBeDefined()
        expect(template).toBeDefined()

        expect(result.componentName).toBe('Button')
        expect(result.props.map((prop) => prop.name)).toEqual([
            'msg',
            'disabled',
            'type',
            'onClick',
        ])
        expect(parsed.errors).toEqual([])
        expect(script?.content).toContain(
            'defineProps<ComponentProps>()',
        )
        expect(template?.content).toContain(
            '<button :type="type" :disabled="disabled" @click="() => onClick?.()">{{ msg }}</button>',
        )
        expect(() =>
            compileScript(parsed.descriptor, { id: 'button' }),
        ).not.toThrow()
        expect(
            compileTemplate({
                source: template?.content ?? '',
                filename: 'Button.vue',
                id: 'button',
            }).errors,
        ).toEqual([])
    })

    it('converts bound attributes and nested JSX elements', () => {
        const result = convertReactToVue(`
            interface Props {
                label: string;
            }
            export const Button = (props: Props) => (
                <button className="primary" disabled>
                    <span>{props.label}</span>
                </button>
            );
        `)

        expect(result.code).toContain('class="primary" disabled')
        expect(result.code).toContain('<span>{{ props.label }}</span>')
        expect(result.props.map((prop) => prop.name)).toEqual([
            'label',
        ])
    })

    it('reports components that do not return a single JSX element', () => {
        expect(() =>
            convertReactToVue(`
                export const Button = () => <><button /><span /></>;
            `),
        ).toThrow('must return one JSX element')
    })

    it('converts state and async effects in a realistic component', () => {
        const reactSource = createTestComponent('UserProfile.tsx', `
import { useEffect, useState } from 'react';

interface User {
  id: number;
  name: string;
}

interface UserProfileProps {
  userId: number;
  onLoaded?: (user: User) => void;
}

export function UserProfile({ userId, onLoaded }: UserProfileProps) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const loadUser = async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch(\`/api/users/\${userId}\`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error('Unable to load user');
        }
        const nextUser: User = await response.json();
        setUser(nextUser);
        onLoaded?.(nextUser);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };
    void loadUser();
    return () => {
      controller.abort();
    };
  }, [userId, onLoaded]);

  return (
    <section>
      <p>{loading ? 'Loading...' : user?.name ?? 'User not found'}</p>
      <p>{error}</p>
      <button disabled={loading} onClick={() => setUser(null)}>Clear</button>
    </section>
  );
}
`)
        const result = convertReactToVue(reactSource)
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup
        const template = parsed.descriptor.template

        expect(result.componentName).toBe('UserProfile')
        expect(result.diagnostics).toEqual([
            expect.objectContaining({
                componentName: 'UserProfile',
                construct: 'useEffect with dependencies',
                severity: 'warning',
            }),
        ])
        expect(parsed.errors).toEqual([])
        expect(script?.content).toContain(
            "import { ref, watch, onMounted } from 'vue'",
        )
        expect(script?.content).toContain(
            'const user = ref<User | null>(null)',
        )
        expect(script?.content).toContain('() => [userId, onLoaded],')
        expect(script?.content).toContain('await fetch(')
        expect(script?.content).toContain('onCleanup(() =>')
        expect(script?.content).toContain('{ immediate: true, flush: \'post\' }')
        expect(script?.content).not.toContain('__cleanupEffect0')
        expect(script?.content).not.toContain('onUnmounted')
        expect(script?.content).toContain(
            'user.value = nextUser',
        )
        expect(template?.content).toContain(
            '@click="() => user = null"',
        )
        expect(() =>
            compileScript(parsed.descriptor, { id: 'user-profile' }),
        ).not.toThrow()
        expect(
            compileTemplate({
                source: template?.content ?? '',
                filename: 'UserProfile.vue',
                id: 'user-profile',
            }).errors,
        ).toEqual([])
    })

    it('reports unsupported hooks with the component and construct', () => {
        try {
            convertReactToVue(`
                export const SearchPanel = () => {
                    const [query, setQuery] = useState('');
                    const result = useReducer(reducer, initialState);
                    return <input value={query} onChange={(event) => setQuery(event.target.value)} />;
                };
            `)
            throw new Error('Expected conversion to fail')
        } catch (error) {
            expect(error).toBeInstanceOf(ReactToVueConversionError)
            expect((error as ReactToVueConversionError).diagnostics).toEqual([
                expect.objectContaining({
                    componentName: 'SearchPanel',
                    construct: 'useReducer',
                    severity: 'error',
                }),
            ])
            expect((error as Error).message).toContain('SearchPanel: useReducer')
        }
    })

    it('still rejects unsupported hooks in state-free JSX expressions', () => {
        expect(() => convertReactToVue(`
            export default function SearchPanel() {
                return <button onClick={() => useReducer(reducer, initialState)}>Search</button>;
            }
        `)).toThrow('SearchPanel: useReducer')
    })

    it('maps mount-only and automatic effects to Vue lifecycle APIs', () => {
        const result = convertReactToVue(`
            import { useEffect, useState } from 'react';

            export const Clock = () => {
                const [ticks, setTicks] = useState(0);

                useEffect(() => {
                    const timer = setInterval(
                        () => setTicks((previous) => previous + 1),
                        1000,
                    );
                    return () => clearInterval(timer);
                }, []);

                useEffect(() => {
                    document.title = String(ticks);
                });

                return <output>{ticks}</output>;
            };
        `)
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup
        const template = parsed.descriptor.template

        expect(script?.content).toContain(
            "import { ref, onMounted, onUnmounted, watchEffect } from 'vue'",
        )
        expect(script?.content).toContain('onMounted(() =>')
        expect(script?.content).toContain('onUnmounted(() =>')
        expect(script?.content).toContain('watchEffect((onCleanup) =>')
        expect(script?.content).toContain('ticks.value = (previous => previous + 1)(ticks.value)')
        expect(script?.content).toContain('document.title = String(ticks.value)')
        expect(template?.content).toContain('{{ ticks }}')
        expect(result.diagnostics).toEqual([
            expect.objectContaining({
                componentName: 'Clock',
                construct: 'useEffect without dependencies',
                severity: 'warning',
            }),
        ])
        expect(() =>
            compileScript(parsed.descriptor, { id: 'clock' }),
        ).not.toThrow()
        expect(
            compileTemplate({
                source: template?.content ?? '',
                filename: 'Clock.vue',
                id: 'clock',
            }).errors,
        ).toEqual([])
    })

    it('does not generate cleanup state for effects without cleanup callbacks', () => {
        const result = convertReactToVue(`
            import { useEffect } from 'react';

            export function PageTitle({ title }: { title: string }) {
                useEffect(() => {
                    document.title = title;
                }, [title]);
                return <h1>{title}</h1>;
            }
        `)
        const parsed = parseSfc(result.code)
        const script = parsed.descriptor.scriptSetup

        expect(script?.content).toContain('onMounted(() =>')
        expect(script?.content).toContain(
            '() => [title],',
        )
        expect(script?.content).not.toContain('__cleanupEffect0')
        expect(script?.content).not.toContain('__runEffect0')
        expect(script?.content).not.toContain('onUnmounted')
        expect(() =>
            compileScript(parsed.descriptor, { id: 'page-title' }),
        ).not.toThrow()
    })

    it('converts namespace useState and functional updates', () => {
        const result = convertReactToVue(`
            import React from 'react';

            export const Counter = () => {
                const [count, setCount] = React.useState(0);
                return (
                    <button onClick={() => setCount((current) => current + 1)}>
                        {count}
                    </button>
                );
            };
        `)
        const parsed = parseSfc(result.code)
        const template = parsed.descriptor.template
        const script = parsed.descriptor.scriptSetup

        expect(script?.content).toContain('const count = ref(0)')
        expect(template?.content).toContain(
            '@click="() => count = (current => current + 1)(count)"',
        )
        expect(template?.content).toContain('{{ count }}')
        expect(
            compileTemplate({
                source: template?.content ?? '',
                filename: 'Counter.vue',
                id: 'counter',
            }).errors,
        ).toEqual([])
    })

    it('diagnoses async useEffect callbacks instead of changing their semantics', () => {
        expect(() =>
            convertReactToVue(`
                export const DataPanel = () => {
                    useEffect(async () => {
                        await loadData();
                    }, []);
                    return <section />;
                };
            `),
        ).toThrow('DataPanel: async useEffect')
    })
})
