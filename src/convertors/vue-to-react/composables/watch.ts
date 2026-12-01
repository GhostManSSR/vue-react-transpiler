import * as t from '@babel/types'
import type { NodePath } from '@babel/traverse'
import { traverse } from '../../../utils/babel.js'
import type { ComposableState } from './types.js'
import {
    collectDependencies,
    transformVueExpression,
} from '../expressions.js'

interface WatchOptions {
    immediate: boolean
    deep: boolean
    flush: 'pre' | 'post' | 'sync' | null
}

function parseWatchOptions(
    options:
        | t.Expression
        | t.SpreadElement
        | t.ArgumentPlaceholder
        | undefined,
    componentName: string,
): WatchOptions {
    const result: WatchOptions = {
        immediate: false,
        deep: false,
        flush: null,
    }

    if (!options) {
        return result
    }

    if (t.isSpreadElement(options) || !t.isObjectExpression(options)) {
        throw new Error(
            `${componentName}: watch options - expected an object literal`,
        )
    }

    for (const property of options.properties) {
        if (t.isSpreadElement(property)) {
            throw new Error(
                `${componentName}: watch options - spread properties are not supported`,
            )
        }

        if (!t.isObjectProperty(property)) {
            continue
        }

        if (!t.isIdentifier(property.key)) {
            continue
        }

        const name = property.key.name

        if (name === 'immediate') {
            if (!t.isBooleanLiteral(property.value)) {
                throw new Error(
                    `${componentName}: watch options - immediate must be a boolean literal`,
                )
            }

            result.immediate = property.value.value
            continue
        }

        if (name === 'deep') {
            if (!t.isBooleanLiteral(property.value)) {
                throw new Error(
                    `${componentName}: watch options - deep must be a boolean literal`,
                )
            }

            result.deep = property.value.value
            continue
        }

        if (name === 'flush') {
            if (!t.isStringLiteral(property.value)) {
                throw new Error(
                    `${componentName}: watch options - flush must be a string literal`,
                )
            }

            const value = property.value.value

            if (
                value !== 'pre' &&
                value !== 'post' &&
                value !== 'sync'
            ) {
                throw new Error(
                    `${componentName}: watch options - unsupported flush value "${value}"`,
                )
            }

            result.flush = value
            continue
        }

        // Остальные Vue watch options намеренно игнорируем.
        // Например:
        // once: true
        //
        // Если захочешь поддержать их отдельно, сюда можно
        // добавить соответствующую трансформацию.
    }

    return result
}

function getSourceDependencies(
    source: t.Expression,
    states: Map<string, ComposableState>,
): Set<string> {
    const dependencies = new Set<string>()

    for (const name of collectDependencies(source, states)) {
        dependencies.add(name)
    }

    const file = t.file(
        t.program([
            t.expressionStatement(t.cloneNode(source, true)),
        ]),
    )
    traverse(file, {
        ReferencedIdentifier(
            path: NodePath<t.Identifier | t.JSXIdentifier>,
        ) {
            if (!t.isIdentifier(path.node)) return
            const name = path.node.name
            if (states.has(name) || !path.scope.hasBinding(name)) {
                dependencies.add(name)
            }
        },
    })

    return dependencies
}

function makeRef(name: string): t.Expression {
    return t.memberExpression(
        t.identifier(name),
        t.identifier('current'),
    )
}

function makeEffectCallback(
    callback: t.ArrowFunctionExpression | t.FunctionExpression,
    states: Map<string, ComposableState>,
    componentName: string,
    readyName: string,
    immediate: boolean,
    cleanupParameter: string | null,
): t.ArrowFunctionExpression {
    const callbackClone = t.cloneNode(callback, true)
    let cleanup: t.Expression | null = null
    if (cleanupParameter && t.isBlockStatement(callbackClone.body)) {
        const lastStatement = callbackClone.body.body.at(-1)
        if (
            lastStatement &&
            t.isExpressionStatement(lastStatement) &&
            t.isCallExpression(lastStatement.expression) &&
            t.isIdentifier(lastStatement.expression.callee, { name: cleanupParameter })
        ) {
            const cleanupCall = lastStatement.expression
            const cleanupArgument = cleanupCall.arguments[0]
            if (
                cleanupCall.arguments.length !== 1 ||
                !cleanupArgument ||
                t.isSpreadElement(cleanupArgument) ||
                (!t.isArrowFunctionExpression(cleanupArgument) &&
                    !t.isFunctionExpression(cleanupArgument)) ||
                cleanupArgument.async
            ) {
                throw new Error(
                    `${componentName}: watch onCleanup - expected one synchronous cleanup function as the final callback statement`,
                )
            }
            cleanup = cleanupArgument
            callbackClone.body.body.pop()
        }

        let invalidCleanupReference = false
        let cleanupCallCount = 0
        traverse(
            t.file(t.program([t.expressionStatement(t.cloneNode(callbackClone, true))])),
            {
                ReferencedIdentifier(path: NodePath<t.Identifier | t.JSXIdentifier>) {
                    if (!t.isIdentifier(path.node, { name: cleanupParameter })) return
                    const parent = path.parentPath
                    if (!parent.isCallExpression() || parent.node.callee !== path.node) {
                        invalidCleanupReference = true
                    } else {
                        cleanupCallCount += 1
                    }
                },
            },
        )
        if (invalidCleanupReference || cleanupCallCount > 0) {
            throw new Error(
                `${componentName}: watch onCleanup - cleanup registration must be the final callback statement`,
            )
        }
    }

    const transformedCallback = transformVueExpression(
        callbackClone,
        states,
        componentName,
    )

    if (
        !t.isArrowFunctionExpression(transformedCallback) &&
        !t.isFunctionExpression(transformedCallback)
    ) {
        throw new Error(
            `${componentName}: watch callback - failed to transform callback`,
        )
    }

    const callbackBody = t.isBlockStatement(
        transformedCallback.body,
    )
        ? transformedCallback.body.body
        : [
            t.returnStatement(
                transformedCallback.body as t.Expression,
            ),
        ]

    const statements: t.Statement[] = []

    if (!immediate) {
        statements.push(
            t.ifStatement(
                t.unaryExpression(
                    '!',
                    t.memberExpression(
                        t.identifier(readyName),
                        t.identifier('current'),
                    ),
                ),
                t.blockStatement([
                    t.expressionStatement(
                        t.assignmentExpression(
                            '=',
                            t.memberExpression(
                                t.identifier(readyName),
                                t.identifier('current'),
                            ),
                            t.booleanLiteral(true),
                        ),
                    ),
                    t.returnStatement(),
                ]),
            ),
        )
    }

    statements.push(...callbackBody)
    if (cleanup) {
        statements.push(
            t.returnStatement(
                transformVueExpression(cleanup, states, componentName),
            ),
        )
    }

    return t.arrowFunctionExpression(
        [],
        t.blockStatement(statements),
    )
}

export function convertWatch(
    call: t.CallExpression,
    states: Map<string, ComposableState>,
    componentName: string,
    watchIndex: number,
    diagnostics: Array<{
        componentName: string
        construct: string
        message: string
        severity: 'warning' | 'error'
    }>,
): t.Statement[] {
    const [source, callback, options] = call.arguments

    if (call.arguments.length > 3) {
        throw new Error(
            `${componentName}: watch - unexpected extra arguments`,
        )
    }

    if (
        !source ||
        !callback ||
        t.isSpreadElement(source) ||
        t.isSpreadElement(callback)
    ) {
        throw new Error(
            `${componentName}: watch - expected a source and callback`,
        )
    }

    if (
        !t.isArrowFunctionExpression(callback) &&
        !t.isFunctionExpression(callback)
    ) {
        throw new Error(
            `${componentName}: watch - callback must be a function`,
        )
    }

    const callbackParameters = new Set(
        callback.params.flatMap((parameter) =>
            t.isIdentifier(parameter) ? [parameter.name] : [],
        ),
    )
    if (
        callback.params.length > 3 ||
        (callback.params.length === 3 && !t.isIdentifier(callback.params[2]))
    ) {
        throw new Error(
            `${componentName}: watch callback - expected at most newValue, oldValue, and onCleanup parameters`,
        )
    }
    const cleanupParameter = callback.params[2] && t.isIdentifier(callback.params[2])
        ? callback.params[2].name
        : null
    let usesCallbackParameters = false
    traverse(
        t.file(t.program([t.expressionStatement(t.cloneNode(callback, true))])),
        {
            ReferencedIdentifier(path: NodePath<t.Identifier | t.JSXIdentifier>) {
                if (t.isIdentifier(path.node) && callbackParameters.has(path.node.name)) {
                    if (path.node.name !== cleanupParameter) {
                        usesCallbackParameters = true
                    }
                }
            },
        },
    )
    if (usesCallbackParameters) {
        throw new Error(
            `${componentName}: watch callback - React effects cannot preserve Vue new/old callback values`,
        )
    }

    const watchOptions = parseWatchOptions(
        options,
        componentName,
    )
    diagnostics.push({
        componentName,
        construct: 'watch',
        message:
            'Translated to a React effect; flush timing, deep observation, and Vue callback scheduling can differ.',
        severity: 'warning',
    })

    /*
     * Vue:
     *
     * watch(
     *   source,
     *   callback,
     *   options
     * )
     *
     * React:
     *
     * useEffect(callback, dependencies)
     *
     * `flush` не имеет прямого аналога в React.
     * useEffect является наиболее близким вариантом
     * для post/pre scheduling.
     */

    const sources = t.isArrayExpression(source)
        ? source.elements
        : [source]

    if (
        sources.some(
            (item) => !item || t.isSpreadElement(item),
        )
    ) {
        throw new Error(
            `${componentName}: watch source - sparse and spread sources are not supported`,
        )
    }

    const dependencies = new Set<string>()

    for (const item of sources) {
        if (
            !item ||
            t.isSpreadElement(item) ||
            t.isArgumentPlaceholder(item)
        ) {
            throw new Error(
                `${componentName}: watch source - sparse, spread, and placeholder sources are not supported`,
            )
        }

        for (const name of getSourceDependencies(item, states)) {
            dependencies.add(name)
        }
    }

    if (dependencies.size === 0) {
        throw new Error(
            `${componentName}: watch source - expected a reactive source`,
        )
    }

    const ready = `__watchReady${watchIndex}`

    /*
     * useRef хранит состояние между render'ами.
     *
     * Для обычного Vue watch:
     *
     * watch(source, callback)
     *
     * callback НЕ вызывается на первом render.
     *
     * Поэтому пропускаем первый useEffect.
     *
     * Для:
     *
     * watch(source, callback, { immediate: true })
     *
     * первый вызов разрешаем.
     */

    const readyDeclaration = watchOptions.immediate
        ? null
        : t.variableDeclaration(
            'const',
            [
                t.variableDeclarator(
                    t.identifier(ready),
                    t.callExpression(
                        t.memberExpression(
                            t.identifier('React'),
                            t.identifier('useRef'),
                        ),
                        [t.booleanLiteral(false)],
                    ),
                ),
            ],
        )

    const effectCallback = makeEffectCallback(
        callback,
        states,
        componentName,
        ready,
        watchOptions.immediate,
        cleanupParameter,
    )

    /*
     * deep: true
     *
     * У React нет прямого аналога Vue deep watcher.
     *
     * Поэтому dependency array остаётся основанным
     * на найденных reactive dependencies.
     *
     * Это корректно для immutable React state,
     * но не полностью эквивалентно Vue deep watch.
     */

    const effect = t.expressionStatement(
        t.callExpression(
            t.memberExpression(
                t.identifier('React'),
                t.identifier('useEffect'),
            ),
            [
                effectCallback,
                t.arrayExpression(
                    [...dependencies].map((name) =>
                        t.identifier(name),
                    ),
                ),
            ],
        ),
    )

    return readyDeclaration ? [readyDeclaration, effect] : [effect]
}