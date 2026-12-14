import { parse } from '@babel/parser'
import * as t from '@babel/types'
import type { NodePath } from '@babel/traverse'
import { traverse } from '../../utils/babel.js'
import type { EmitInfo } from '../../types.js'
import {
    assertSynchronousComposableCallback,
    convertComputed,
    convertLifecycle,
    convertNextTick,
    convertReactive,
    convertRef,
    convertWatch,
    convertWatchEffect,
    type ComposableState,
} from './composables/index.js'
import {
    transformVueExpression,
    transformVueStatement,
} from './expressions.js'
import { eventNameToReactProp } from './template.js'

const lifecycleHooks = new Set([
    'onMounted',
    'onBeforeMount',
    'onUpdated',
    'onUnmounted',
    'onBeforeUnmount',
])
const supportedVueComposables = new Set([
    'ref',
    'reactive',
    'computed',
    'watch',
    'watchEffect',
    'nextTick',
    ...lifecycleHooks,
])

export interface VueScriptResult {
    moduleStatements: t.Statement[]
    componentStatements: t.Statement[]
    states: Map<string, ComposableState>
    isAsyncComponent: boolean
    diagnostics: Array<{
        componentName: string
        construct: string
        message: string
        severity: 'warning' | 'error'
    }>
}

function fail(componentName: string, construct: string, message: string): never {
    throw new Error(`${componentName}: ${construct} - ${message}`)
}

function getCalleeName(
    node: t.Node | null | undefined,
    importedNames: Map<string, string>,
    namespaceImports: Set<string>,
): string | null {
    if (!node || !t.isCallExpression(node)) return null
    if (t.isIdentifier(node.callee)) {
        return importedNames.get(node.callee.name) ??
            (supportedVueComposables.has(node.callee.name) ? node.callee.name : null)
    }
    if (
        t.isMemberExpression(node.callee) &&
        !node.callee.computed &&
        t.isIdentifier(node.callee.object) &&
        namespaceImports.has(node.callee.object.name) &&
        t.isIdentifier(node.callee.property)
    ) {
        return node.callee.property.name
    }
    return null
}

function getDeclaratorName(
    declaration: t.VariableDeclarator,
    componentName: string,
): string {
    if (!t.isIdentifier(declaration.id)) {
        fail(componentName, 'Vue composable', 'composables must be assigned to a single identifier')
    }
    return declaration.id.name
}

function getLocalComposableFunction(
    declaration: t.VariableDeclarator | undefined,
): { name: string; fn: t.ArrowFunctionExpression | t.FunctionExpression } | null {
    if (
        !declaration ||
        !t.isIdentifier(declaration.id) ||
        !/^use[A-Z]/.test(declaration.id.name) ||
        (!t.isArrowFunctionExpression(declaration.init) &&
            !t.isFunctionExpression(declaration.init))
    ) {
        return null
    }
    return { name: declaration.id.name, fn: declaration.init }
}

interface ComposableSource {
    name: string
    fn: t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression
    statement: t.Statement
}

function getComposableSource(
    statement: t.Statement,
): ComposableSource | null {
    const declaration = t.isExportNamedDeclaration(statement)
        ? statement.declaration
        : statement
    if (
        t.isFunctionDeclaration(declaration) &&
        declaration.id &&
        /^use[A-Z]/.test(declaration.id.name)
    ) {
        return { name: declaration.id.name, fn: declaration, statement }
    }
    if (
        t.isVariableDeclaration(declaration) &&
        declaration.declarations.length === 1
    ) {
        const composable = getLocalComposableFunction(declaration.declarations[0])
        if (composable) return { ...composable, statement }
    }
    return null
}

function createTranslatedComposable(
    source: ComposableSource,
    localName: string,
    body: t.Statement[],
): t.Statement {
    if (t.isFunctionDeclaration(source.fn)) {
        const declaration = t.cloneNode(source.fn, true)
        declaration.id = t.identifier(localName)
        declaration.body = t.blockStatement(body)
        return declaration
    }
    const originalDeclaration = t.isExportNamedDeclaration(source.statement)
        ? source.statement.declaration
        : source.statement
    if (!t.isVariableDeclaration(originalDeclaration)) {
        return t.variableDeclaration('const', [
            t.variableDeclarator(
                t.identifier(localName),
                t.arrowFunctionExpression(
                    source.fn.params.map((parameter) => t.cloneNode(parameter, true)),
                    t.blockStatement(body),
                ),
            ),
        ])
    }
    const declaration = t.cloneNode(originalDeclaration, true)
    const declarator = declaration.declarations[0]
    if (!declarator || !t.isIdentifier(declarator.id)) {
        fail(localName, 'composable', 'expected a named composable function')
    }
    declarator.id.name = localName
    const fn = declarator.init
    if (!t.isArrowFunctionExpression(fn) && !t.isFunctionExpression(fn)) {
        fail(localName, 'composable', 'expected an arrow or function expression')
    }
    fn.body = t.blockStatement(body)
    return declaration
}

function getSetterName(name: string, states: Map<string, ComposableState>): string {
    const setter = `set${name.charAt(0).toUpperCase()}${name.slice(1)}`
    if ([...states.values()].some((state) => state.setter === setter)) {
        throw new Error(`State setter name collision: ${setter}`)
    }
    return setter
}

function collectVueImports(
    program: t.Program,
    importedNames: Map<string, string>,
    namespaceImports: Set<string>,
): void {
    for (const statement of program.body) {
        if (!t.isImportDeclaration(statement) || statement.source.value !== 'vue') continue
        for (const specifier of statement.specifiers) {
            if (t.isImportNamespaceSpecifier(specifier)) {
                namespaceImports.add(specifier.local.name)
                continue
            }
            if (t.isImportDefaultSpecifier(specifier)) {
                namespaceImports.add(specifier.local.name)
                continue
            }
            if (!t.isImportSpecifier(specifier) || !t.isIdentifier(specifier.imported)) continue
            const imported = specifier.imported.name
            if (supportedVueComposables.has(imported)) {
                importedNames.set(specifier.local.name, imported)
            }
        }
    }
}

function validateNamespaceCalls(
    program: t.Program,
    namespaceImports: Set<string>,
    componentName: string,
): void {
    traverse(t.file(program), {
        MemberExpression(path: NodePath<t.MemberExpression>) {
            const { object, property, computed } = path.node
            if (
                !t.isIdentifier(object) ||
                !namespaceImports.has(object.name)
            ) return
            const member = !computed && t.isIdentifier(property)
                ? property.name
                : null
            if (!member || !supportedVueComposables.has(member)) {
                fail(
                    componentName,
                    'Vue namespace access',
                    'only the listed Vue composables can be translated',
                )
            }
        },
    })
}

function isMacroCall(
    node: t.Node | null | undefined,
    macroName: 'defineProps' | 'defineEmits',
): boolean {
    return t.isCallExpression(node) &&
        t.isIdentifier(node.callee, { name: macroName })
}

function transformScriptCalls(
    statement: t.Statement,
    componentName: string,
    importedNames: Map<string, string>,
    namespaceImports: Set<string>,
    emitInfo: EmitInfo | null,
    diagnostics: VueScriptResult['diagnostics'],
): t.Statement {
    const clone = t.cloneNode(statement, true)
    const file = t.file(t.program([clone]))
    traverse(file, {
        CallExpression(path: NodePath<t.CallExpression>) {
            const name = getCalleeName(path.node, importedNames, namespaceImports)
            if (name === 'nextTick') {
                diagnostics.push({
                    componentName,
                    construct: 'nextTick',
                    message: 'Mapped to a Promise microtask; code relying on Vue DOM flush timing needs manual review.',
                    severity: 'warning',
                })
                path.replaceWith(convertNextTick(path.node))
                path.skip()
                return
            }
            if (
                emitInfo &&
                t.isIdentifier(path.node.callee, { name: emitInfo.variableName })
            ) {
                const eventArgument = path.node.arguments[0]
                if (
                    path.node.arguments.length !== 1 ||
                    !eventArgument ||
                    !t.isStringLiteral(eventArgument)
                ) {
                    fail(
                        emitInfo.variableName,
                        'emit',
                        'only event names without payload arguments are supported',
                    )
                }
                if (!emitInfo.events.includes(eventArgument.value)) {
                    fail(
                        emitInfo.variableName,
                        eventArgument.value,
                        'event is not declared in defineEmits',
                    )
                }
                path.replaceWith(
                    t.optionalCallExpression(
                        t.identifier(eventNameToReactProp(eventArgument.value)),
                        [],
                        true,
                    ),
                )
                path.skip()
            }
        },
    })
    return file.program.body[0] as t.Statement
}

function transformComposableDeclaration(
    name: string,
    declarationName: string,
    call: t.CallExpression,
    context: {
        componentName: string
        states: Map<string, ComposableState>
        diagnostics: VueScriptResult['diagnostics']
    },
): t.Statement {
    const { componentName, states } = context
    const initialValue = call.arguments[0]
    if (initialValue && t.isSpreadElement(initialValue)) {
        fail(componentName, name, 'spread arguments are not supported')
    }

    if (name === 'ref' || name === 'reactive') {
        if (
            call.arguments.length > 1 ||
            (initialValue && !t.isExpression(initialValue))
        ) {
            fail(componentName, name, 'expected at most one expression initializer')
        }
        if (name === 'reactive' && !initialValue) {
            fail(componentName, name, 'an object initializer is required')
        }
        if (
            name === 'reactive' &&
            initialValue &&
            !t.isObjectExpression(initialValue)
        ) {
            fail(componentName, name, 'only object literal initializers are supported')
        }
        const setter = states.get(declarationName)?.setter ??
            getSetterName(declarationName, states)
        const typeParameters = call.typeParameters
            ? t.cloneNode(call.typeParameters, true)
            : undefined
        states.set(declarationName, {
            name: declarationName,
            setter,
            kind: name,
        })
        return name === 'ref'
            ? convertRef(
                declarationName,
                setter,
                initialValue && t.isExpression(initialValue)
                    ? initialValue
                    : t.identifier('undefined'),
                typeParameters,
            )
            : convertReactive(
                declarationName,
                setter,
                initialValue as t.Expression,
                typeParameters,
            )
    }

    if (name === 'computed') {
        context.diagnostics.push({
            componentName,
            construct: name,
            message: 'Recalculated on each React render to avoid stale dependencies; memoization and object identity can differ.',
            severity: 'warning',
        })
        if (
            call.arguments.length !== 1 ||
            !initialValue ||
            !t.isExpression(initialValue)
        ) {
            fail(componentName, 'computed', 'expected a getter function')
        }
        if (
            !t.isArrowFunctionExpression(initialValue) &&
            !t.isFunctionExpression(initialValue)
        ) {
            fail(componentName, 'computed', 'expected a getter function')
        }
        if (initialValue.params.length > 0 || initialValue.async) {
            fail(componentName, 'computed', 'getter must be synchronous and have no parameters')
        }
        const getter = t.cloneNode(initialValue, true)
        if (t.isArrowFunctionExpression(getter) || t.isFunctionExpression(getter)) {
            if (t.isBlockStatement(getter.body)) {
                getter.body.body = getter.body.body.map((statement) =>
                    transformVueStatement(statement, states, componentName),
                )
            } else if (t.isExpression(getter.body)) {
                getter.body = transformVueExpression(
                    getter.body,
                    states,
                    componentName,
                )
            } else {
                fail(componentName, 'computed', 'getter body is not supported')
            }
        }
        states.set(declarationName, {
            name: declarationName,
            setter: '',
            kind: 'computed',
        })
        return convertComputed(declarationName, getter)
    }

    return fail(componentName, name, 'unsupported composable')
}

function transformCallStatement(
    statement: t.ExpressionStatement,
    name: string,
    call: t.CallExpression,
    states: Map<string, ComposableState>,
    componentName: string,
    watchIndex: number,
    lifecycleIndex: number,
    diagnostics: VueScriptResult['diagnostics'],
): t.Statement[] {
    if (name === 'watch') {
        return convertWatch(
            call,
            states,
            componentName,
            watchIndex,
            diagnostics,
        )
    }
    if (name === 'watchEffect') {
        if (call.arguments.length !== 1) {
            fail(componentName, name, 'expected exactly one callback argument')
        }
        diagnostics.push({
            componentName,
            construct: name,
            message: 'Translated to a post-render effect without a dependency list; unrelated renders can rerun it.',
            severity: 'warning',
        })
        assertSynchronousComposableCallback(call.arguments[0], componentName, name)
        return [
            transformVueStatement(
                convertWatchEffect(call.arguments[0], states, componentName),
                states,
                componentName,
            ),
        ]
    }
    if (lifecycleHooks.has(name)) {
        if (call.arguments.length !== 1) {
            fail(componentName, name, 'expected exactly one callback argument')
        }
        if (name === 'onBeforeMount') {
            fail(componentName, name, 'React has no equivalent that runs before the first DOM commit')
        }
        assertSynchronousComposableCallback(call.arguments[0], componentName, name)
        if (name === 'onMounted' || name === 'onUpdated') {
            diagnostics.push({
                componentName,
                construct: name,
                message: 'Mapped to a React effect; lifecycle timing differs from Vue.',
                severity: 'warning',
            })
        }
        if (name === 'onUnmounted') {
            diagnostics.push({
                componentName,
                construct: name,
                message: 'Mapped to a React effect cleanup; Vue and React unmount timing can differ.',
                severity: 'warning',
            })
        }
        return convertLifecycle(
            name,
            call.arguments[0],
            componentName,
            lifecycleIndex,
        ).map((statement) =>
            transformVueStatement(
                statement,
                states,
                componentName,
            ),
        )
    }
    return [transformVueStatement(statement, states, componentName)]
}

function getMountedWatchCall(
    call: t.CallExpression,
    importedNames: Map<string, string>,
    namespaceImports: Set<string>,
): t.CallExpression | null {
    const callback = call.arguments[0]
    if (
        !callback ||
        t.isSpreadElement(callback) ||
        (!t.isArrowFunctionExpression(callback) &&
            !t.isFunctionExpression(callback)) ||
        callback.async ||
        callback.params.length > 0
    ) {
        return null
    }
    const callbackStatement = t.isBlockStatement(callback.body)
        ? callback.body.body.length === 1
            ? callback.body.body[0]
            : null
        : t.isCallExpression(callback.body)
            ? t.expressionStatement(callback.body)
            : null
    if (
        !callbackStatement ||
        !t.isExpressionStatement(callbackStatement) ||
        !t.isCallExpression(callbackStatement.expression) ||
        getCalleeName(callbackStatement.expression, importedNames, namespaceImports) !== 'watch'
    ) {
        return null
    }
    return callbackStatement.expression
}

function transformLocalComposable(
    name: string,
    sourceBody: t.Statement[],
    componentName: string,
    importedNames: Map<string, string>,
    namespaceImports: Set<string>,
    emitInfo: EmitInfo | null,
    diagnostics: VueScriptResult['diagnostics'],
    watchStart: number,
    lifecycleStart: number,
): { body: t.Statement[]; watchCount: number; lifecycleCount: number } {
    const states = new Map<string, ComposableState>()
    for (const statement of sourceBody) {
        if (!t.isVariableDeclaration(statement)) continue
        for (const declarator of statement.declarations) {
            const composableName = getCalleeName(
                declarator.init,
                importedNames,
                namespaceImports,
            )
            if (!composableName || !['ref', 'reactive', 'computed'].includes(composableName)) {
                continue
            }
            const stateName = getDeclaratorName(declarator, componentName)
            const setter = composableName === 'computed'
                ? ''
                : getSetterName(stateName, states)
            states.set(stateName, {
                name: stateName,
                setter,
                kind: composableName as ComposableState['kind'],
            })
        }
    }

    let watchCount = 0
    let lifecycleCount = 0
    const body: t.Statement[] = []
    for (const statement of sourceBody) {
        if (t.isVariableDeclaration(statement)) {
            for (const declarator of statement.declarations) {
                const composableName = getCalleeName(
                    declarator.init,
                    importedNames,
                    namespaceImports,
                )
                if (
                    composableName &&
                    ['ref', 'reactive', 'computed'].includes(composableName)
                ) {
                    body.push(transformComposableDeclaration(
                        composableName,
                        getDeclaratorName(declarator, componentName),
                        declarator.init as t.CallExpression,
                        { componentName, states, diagnostics },
                    ))
                    continue
                }
                const transformed = transformScriptCalls(
                    t.variableDeclaration(statement.kind, [
                        t.cloneNode(declarator, true),
                    ]),
                    componentName,
                    importedNames,
                    namespaceImports,
                    emitInfo,
                    diagnostics,
                )
                body.push(transformVueStatement(transformed, states, componentName))
            }
            continue
        }

        if (t.isExpressionStatement(statement) && t.isCallExpression(statement.expression)) {
            const composableName = getCalleeName(
                statement.expression,
                importedNames,
                namespaceImports,
            )
            const mountedWatch = composableName === 'onMounted'
                ? getMountedWatchCall(
                    statement.expression,
                    importedNames,
                    namespaceImports,
                )
                : null
            const translatedName = mountedWatch ? 'watch' : composableName
            const translatedCall = mountedWatch ?? statement.expression
            if (
                translatedName &&
                ['watch', 'watchEffect', ...lifecycleHooks].includes(translatedName)
            ) {
                const translated = transformCallStatement(
                    statement,
                    translatedName,
                    translatedCall,
                    states,
                    componentName,
                    watchStart + watchCount,
                    lifecycleStart + lifecycleCount,
                    diagnostics,
                )
                watchCount += translatedName === 'watch' ? 1 : 0
                lifecycleCount += !mountedWatch && lifecycleHooks.has(translatedName) ? 1 : 0
                body.push(...translated.map((item) => {
                    const callsTransformed = transformScriptCalls(
                        item,
                        componentName,
                        importedNames,
                        namespaceImports,
                        emitInfo,
                        diagnostics,
                    )
                    return transformVueStatement(callsTransformed, states, componentName)
                }))
                continue
            }
        }

        const callsTransformed = transformScriptCalls(
            statement,
            componentName,
            importedNames,
            namespaceImports,
            emitInfo,
            diagnostics,
        )
        body.push(transformVueStatement(callsTransformed, states, componentName))
    }

    diagnostics.push({
        componentName,
        construct: name,
        message: 'Local Vue composable body was inspected and translated as a React custom hook; verify framework-specific timing and returned values.',
        severity: 'warning',
    })
    return { body, watchCount, lifecycleCount }
}

export function convertVueScript(
    source: string,
    componentName: string,
    emitInfo: EmitInfo | null = null,
    customComposableSources: string[] = [],
): VueScriptResult {
    const ast = parse(source, {
        sourceType: 'module',
        plugins: ['typescript', 'jsx'],
    })
    let isAsyncComponent = false
    traverse(ast, {
        AwaitExpression(path: NodePath<t.AwaitExpression>) {
            if (!path.getFunctionParent()) {
                isAsyncComponent = true
            }
        },
    })
    const importedNames = new Map<string, string>()
    const namespaceImports = new Set<string>()
    collectVueImports(ast.program, importedNames, namespaceImports)
    validateNamespaceCalls(ast.program, namespaceImports, componentName)
    if (isAsyncComponent) {
        traverse(ast, {
            CallExpression(path: NodePath<t.CallExpression>) {
                const composableName = getCalleeName(
                    path.node,
                    importedNames,
                    namespaceImports,
                )
                if (composableName) {
                    fail(
                        componentName,
                        composableName,
                        'Vue composables cannot be represented inside a React Server Component',
                    )
                }
                if (
                    t.isIdentifier(path.node.callee) &&
                    /^use[A-Z]/.test(path.node.callee.name)
                ) {
                    fail(
                        componentName,
                        path.node.callee.name,
                        'Custom hooks cannot be represented inside a React Server Component',
                    )
                }
            },
        })
    }
    const diagnostics: VueScriptResult['diagnostics'] = []
    const importedComposableNames = new Map<string, string>()
    for (const statement of ast.program.body) {
        if (!t.isImportDeclaration(statement) || statement.source.value === 'vue') continue
        for (const specifier of statement.specifiers) {
            if (
                t.isImportSpecifier(specifier) &&
                t.isIdentifier(specifier.imported) &&
                /^use[A-Z]/.test(specifier.imported.name)
            ) {
                importedComposableNames.set(specifier.local.name, specifier.imported.name)
            }
        }
    }
    const composableSources = new Map<
        string,
        { source: ComposableSource; importedNames: Map<string, string>; namespaces: Set<string> }
    >()
    const blockedComposableSources = new Set<string>()
    for (const sourceText of customComposableSources) {
        const sourceAst = parse(sourceText, {
            sourceType: 'module',
            plugins: ['typescript', 'jsx'],
        })
        const sourceImportedNames = new Map<string, string>()
        const sourceNamespaces = new Set<string>()
        collectVueImports(sourceAst.program, sourceImportedNames, sourceNamespaces)
        const hasExternalImports = sourceAst.program.body.some(
            (statement) =>
                t.isImportDeclaration(statement) &&
                statement.source.value !== 'vue',
        )
        for (const statement of sourceAst.program.body) {
            const composable = getComposableSource(statement)
            if (!composable) continue
            if (hasExternalImports) {
                blockedComposableSources.add(composable.name)
                continue
            }
            composableSources.set(composable.name, {
                source: composable,
                importedNames: sourceImportedNames,
                namespaces: sourceNamespaces,
            })
        }
    }

    const states = new Map<string, ComposableState>()
    for (const statement of ast.program.body) {
        if (!t.isVariableDeclaration(statement)) continue
        for (const declaration of statement.declarations) {
            const name = getCalleeName(declaration.init, importedNames, namespaceImports)
            if (name && ['ref', 'reactive', 'computed'].includes(name)) {
                const variableName = getDeclaratorName(declaration, componentName)
                states.set(variableName, {
                    name: variableName,
                    setter: '',
                    kind: name as ComposableState['kind'],
                })
            }
        }
    }
    for (const [name, state] of states) {
        if (state.kind === 'ref' || state.kind === 'reactive') {
            states.set(name, { ...state, setter: getSetterName(name, states) })
        }
    }

    const moduleStatements: t.Statement[] = []
    const componentStatements: t.Statement[] = []
    let watchIndex = 0
    let lifecycleIndex = 0
    const convertedComposableNames = new Set<string>()
    for (const [localName, importedName] of importedComposableNames) {
        const source = composableSources.get(importedName)
        if (!source) {
            diagnostics.push({
                componentName,
                construct: localName,
                message: blockedComposableSources.has(importedName)
                    ? 'Imported composable has additional module imports and was kept as an external dependency; its body cannot be translated safely.'
                    : 'Imported composable source was not provided or could not be resolved; its body was not inspected.',
                severity: 'warning',
            })
            continue
        }
        if (source.source.fn.async) {
            fail(
                componentName,
                localName,
                'async composables cannot be represented as React custom hooks',
            )
        }
        const fnBody = source.source.fn.body
        const sourceBody = t.isBlockStatement(fnBody)
            ? fnBody.body
            : [t.returnStatement(fnBody)]
        const transformed = transformLocalComposable(
            localName,
            sourceBody,
            componentName,
            source.importedNames,
            source.namespaces,
            emitInfo,
            diagnostics,
            watchIndex,
            lifecycleIndex,
        )
        componentStatements.push(
            createTranslatedComposable(source.source, localName, transformed.body),
        )
        convertedComposableNames.add(localName)
        watchIndex += transformed.watchCount
        lifecycleIndex += transformed.lifecycleCount
    }
    for (const statement of ast.program.body) {
        if (
            t.isExpressionStatement(statement) &&
            (isMacroCall(statement.expression, 'defineProps') ||
                isMacroCall(statement.expression, 'defineEmits'))
        ) {
            continue
        }
        if (t.isImportDeclaration(statement) && statement.source.value === 'vue') {
            const remaining = statement.specifiers.filter((specifier) => {
                if (t.isImportDefaultSpecifier(specifier) ||
                    t.isImportNamespaceSpecifier(specifier)) {
                    return false
                }
                if (!t.isImportSpecifier(specifier) || !t.isIdentifier(specifier.imported)) {
                    return true
                }
                return !supportedVueComposables.has(specifier.imported.name)
            })
            if (remaining.length > 0) {
                const unknown = remaining.find((specifier) =>
                    t.isImportSpecifier(specifier) &&
                    t.isIdentifier(specifier.imported) &&
                    specifier.importKind !== 'type',
                )
                if (unknown) {
                    fail(
                        componentName,
                        'Vue import',
                        'Vue runtime imports outside the supported composables cannot be emitted in React',
                    )
                }
                moduleStatements.push(t.importDeclaration(remaining, statement.source))
            }
            continue
        }
        if (
            t.isTSInterfaceDeclaration(statement) ||
            t.isTSTypeAliasDeclaration(statement)
        ) {
            moduleStatements.push(
                t.isExportNamedDeclaration(statement)
                    ? statement
                    : t.exportNamedDeclaration(statement),
            )
            continue
        }
        if (t.isVariableDeclaration(statement) && statement.declarations.length === 1) {
            const declarator = statement.declarations[0]
            const localComposable = getLocalComposableFunction(declarator)
            if (declarator && localComposable) {
                if (localComposable.fn.async) {
                    fail(
                        componentName,
                        localComposable.name,
                        'async composables cannot be represented as React custom hooks',
                    )
                }
                const sourceBody = t.isBlockStatement(localComposable.fn.body)
                    ? localComposable.fn.body.body
                    : [t.returnStatement(localComposable.fn.body)]
                const transformed = transformLocalComposable(
                    localComposable.name,
                    sourceBody,
                    componentName,
                    importedNames,
                    namespaceImports,
                    emitInfo,
                    diagnostics,
                    watchIndex,
                    lifecycleIndex,
                )
                const converted = t.cloneNode(statement, true)
                const convertedInitializer = converted.declarations[0]?.init
                if (
                    t.isArrowFunctionExpression(convertedInitializer) ||
                    t.isFunctionExpression(convertedInitializer)
                ) {
                    convertedInitializer.body = t.blockStatement(transformed.body)
                }
                componentStatements.push(converted)
                watchIndex += transformed.watchCount
                lifecycleIndex += transformed.lifecycleCount
                continue
            }
        }
        if (
            t.isFunctionDeclaration(statement) &&
            statement.id &&
            /^use[A-Z]/.test(statement.id.name)
        ) {
            if (statement.async) {
                fail(
                    componentName,
                    statement.id.name,
                    'async composables cannot be represented as React custom hooks',
                )
            }
            const transformed = transformLocalComposable(
                statement.id.name,
                statement.body.body,
                componentName,
                importedNames,
                namespaceImports,
                emitInfo,
                diagnostics,
                watchIndex,
                lifecycleIndex,
            )
            componentStatements.push(
                t.functionDeclaration(
                    t.cloneNode(statement.id),
                    statement.params.map((parameter) => t.cloneNode(parameter, true)),
                    t.blockStatement(transformed.body),
                    statement.generator,
                    statement.async,
                ),
            )
            watchIndex += transformed.watchCount
            lifecycleIndex += transformed.lifecycleCount
            continue
        }
        if (t.isImportDeclaration(statement)) {
            const remaining = statement.specifiers.filter(
                (specifier) =>
                    !(
                        t.isImportSpecifier(specifier) &&
                        convertedComposableNames.has(specifier.local.name)
                    ),
            )
            if (remaining.length) {
                moduleStatements.push(
                    t.importDeclaration(remaining, t.cloneNode(statement.source)),
                )
            }
            continue
        }

        const statements = t.isVariableDeclaration(statement)
            ? statement.declarations.flatMap((declaration): t.Statement[] => {
                if (isMacroCall(declaration.init, 'defineProps') ||
                    isMacroCall(declaration.init, 'defineEmits')) {
                    return []
                }
                const composableName = getCalleeName(
                    declaration.init,
                    importedNames,
                    namespaceImports,
                )
                if (
                    composableName &&
                    ['ref', 'reactive', 'computed'].includes(composableName)
                ) {
                    const generated = transformComposableDeclaration(
                        composableName,
                        getDeclaratorName(declaration, componentName),
                        declaration.init as t.CallExpression,
                        { componentName, states, diagnostics },
                    )
                    return [generated]
                }
                const single = t.variableDeclaration(statement.kind, [t.cloneNode(declaration, true)])
                const tickTransformed = transformScriptCalls(
                    single,
                    componentName,
                    importedNames,
                    namespaceImports,
                    emitInfo,
                    diagnostics,
                )
                return [transformVueStatement(tickTransformed, states, componentName)]
            })
            : [statement]

        for (const item of statements) {
            if (t.isExpressionStatement(item) && t.isCallExpression(item.expression)) {
                const composableName = getCalleeName(
                    item.expression,
                    importedNames,
                    namespaceImports,
                )
                const mountedWatch = composableName === 'onMounted'
                    ? getMountedWatchCall(
                        item.expression,
                        importedNames,
                        namespaceImports,
                    )
                    : null
                const translatedName = mountedWatch ? 'watch' : composableName
                const translatedCall = mountedWatch ?? item.expression
                if (
                    translatedName &&
                    ['watch', 'watchEffect', ...lifecycleHooks].includes(translatedName)
                ) {
                    const translatedStatements = transformCallStatement(
                        item,
                        translatedName,
                        translatedCall,
                        states,
                        componentName,
                        watchIndex,
                        lifecycleIndex,
                        diagnostics,
                    )
                    componentStatements.push(
                        ...translatedStatements.map((translated) =>
                            transformScriptCalls(
                                translated,
                                componentName,
                                importedNames,
                                namespaceImports,
                                emitInfo,
                                diagnostics,
                            ),
                        ),
                    )
                    if (translatedName === 'watch') watchIndex += 1
                    if (!mountedWatch && lifecycleHooks.has(translatedName)) {
                        lifecycleIndex += 1
                    }
                    continue
                }
            }
            const nextTickTransformed = transformScriptCalls(
                item,
                componentName,
                importedNames,
                namespaceImports,
                emitInfo,
                diagnostics,
            )
            const reactiveTransformed =
                t.isImportDeclaration(nextTickTransformed)
                    ? nextTickTransformed
                    : transformVueStatement(
                        nextTickTransformed,
                        states,
                        componentName,
                    )

            if (
                t.isExportNamedDeclaration(reactiveTransformed) ||
                t.isExportDefaultDeclaration(reactiveTransformed)
            ) {
                moduleStatements.push(reactiveTransformed)
            } else {
                componentStatements.push(reactiveTransformed)
            }
        }
    }

    return {
        moduleStatements,
        componentStatements,
        states,
        isAsyncComponent,
        diagnostics,
    }
}
