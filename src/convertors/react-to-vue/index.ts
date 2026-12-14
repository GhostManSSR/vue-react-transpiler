import { parse } from '@babel/parser'
import * as t from '@babel/types'
import { traverse } from '../../utils/babel.js'
import { getComponent, type ComponentInfo } from './component.js'
import { getProps } from './props.js'
import {
    printNode,
    transformExpression,
    transformNode,
    type ExpressionMode,
} from './expressions.js'
import { transformElement } from './template.js'
import {
    ReactToVueConversionError,
    unsupported,
    getHookName,
    getRefBinding,
    getStateBinding,
    isHookCall,
    transformHookCall,
    type StateBinding,
} from './hooks/index.js'
import type {
    ReactToVueDiagnostic,
    ReactToVueOptions,
    ReactToVueResult,
} from './types.js'

function isReactImport(statement: t.ImportDeclaration): boolean {
    return statement.source.value === 'react'
}

function getCreateContextCall(
    node: t.Node | null | undefined,
): t.CallExpression | null {
    if (!t.isCallExpression(node)) return null
    if (t.isIdentifier(node.callee, { name: 'createContext' })) return node
    if (
        t.isMemberExpression(node.callee) &&
        t.isIdentifier(node.callee.object, { name: 'React' }) &&
        t.isIdentifier(node.callee.property, { name: 'createContext' })
    ) {
        return node
    }
    return null
}

interface PreparedScript {
    code: string
    states: Map<string, StateBinding>
    diagnostics: ReactToVueDiagnostic[]
    customHookNames: Set<string>
}

interface CustomHookSource {
    name: string
    declaration: t.FunctionDeclaration | t.VariableDeclarator
    fn: t.FunctionDeclaration | t.ArrowFunctionExpression | t.FunctionExpression
}

interface CustomHookInfo extends CustomHookSource {
    states: Map<string, StateBinding>
    returnBindings: Map<string, { stateName: string; setterName: string | null }>
    code: string
}

function getCustomHookInfo(
    declaration: t.Statement,
): CustomHookSource | null {
    const node = t.isExportNamedDeclaration(declaration)
        ? declaration.declaration
        : declaration
    if (
        t.isFunctionDeclaration(node) &&
        node.id &&
        /^use[A-Z]/.test(node.id.name)
    ) {
        return {
            name: node.id.name,
            declaration: node,
            fn: node,
        }
    }
    if (!t.isVariableDeclaration(node)) return null
    if (node.declarations.length !== 1) return null
    const hook = node.declarations.find((item) =>
        t.isIdentifier(item.id) &&
        /^use[A-Z]/.test(item.id.name) &&
        (t.isArrowFunctionExpression(item.init) || t.isFunctionExpression(item.init)),
    )
    if (
        !hook ||
        !t.isIdentifier(hook.id) ||
        (!t.isArrowFunctionExpression(hook.init) && !t.isFunctionExpression(hook.init))
    ) {
        return null
    }
    return { name: hook.id.name, declaration: hook, fn: hook.init }
}

function customHookBody(
    fn: CustomHookSource['fn'],
    componentName: string,
): t.Statement[] {
    if (t.isBlockStatement(fn.body)) return [...fn.body.body]
    if (t.isExpression(fn.body)) return [t.returnStatement(fn.body)]
    return unsupported(componentName, 'custom hook', 'Expected a synchronous function body')
}

function getPatternIdentifier(
    pattern: t.LVal,
    key: string,
): t.Identifier | null {
    if (t.isArrayPattern(pattern)) {
        const index = Number(key)
        const value = Number.isInteger(index) ? pattern.elements[index] : null
        return t.isIdentifier(value)
            ? value
            : t.isAssignmentPattern(value) && t.isIdentifier(value.left)
                ? value.left
                : null
    }
    if (!t.isObjectPattern(pattern)) return null
    const property = pattern.properties.find((candidate) => {
        if (!t.isObjectProperty(candidate)) return false
        const name = t.isIdentifier(candidate.key)
            ? candidate.key.name
            : t.isStringLiteral(candidate.key)
                ? candidate.key.value
                : null
        return name === key
    })
    if (!property || !t.isObjectProperty(property)) return null
    const value = property.value
    return t.isIdentifier(value)
        ? value
        : t.isAssignmentPattern(value) && t.isIdentifier(value.left)
            ? value.left
            : null
}

function transformCustomHook(
    hook: CustomHookSource,
    componentName: string,
    vueImports: Set<string>,
    diagnostics: ReactToVueDiagnostic[],
    allowedHooks: ReadonlySet<string>,
): CustomHookInfo {
    const body = customHookBody(hook.fn, componentName)
    const states = new Map<string, StateBinding>()
    const stateDeclarations = new Map<t.VariableDeclarator, StateBinding>()
    for (const statement of body) {
        t.traverseFast(statement, (node) => {
            if (isHookCall(node, 'useContext')) {
                vueImports.add('inject')
                diagnostics.push({
                    componentName,
                    construct: 'useContext in custom hook',
                    message:
                        'Mapped to inject() using the context variable name as a string key; convert the matching React Provider to provide() with the same key.',
                    severity: 'warning',
                })
            }
        })
        if (!t.isVariableDeclaration(statement)) continue
        for (const declaration of statement.declarations) {
            const state = getStateBinding(declaration, hook.name)
            const ref = getRefBinding(declaration, hook.name)
            const binding = state ?? ref
            if (!binding) continue
            states.set(binding.name, binding)
            stateDeclarations.set(declaration, binding)
        }
    }

    const returnStatement = [...body].reverse().find(t.isReturnStatement)
    const returnBindings = new Map<string, { stateName: string; setterName: string | null }>()
    if (returnStatement?.argument) {
        const values = t.isObjectExpression(returnStatement.argument)
            ? returnStatement.argument.properties.flatMap((property) => {
                if (!t.isObjectProperty(property) || property.computed) return []
                const key = t.isIdentifier(property.key)
                    ? property.key.name
                    : t.isStringLiteral(property.key)
                        ? property.key.value
                        : null
                return key ? [[key, property.value] as const] : []
            })
            : t.isArrayExpression(returnStatement.argument)
                ? returnStatement.argument.elements.flatMap((value, index) =>
                    value ? [[String(index), value] as const] : [],
                )
                : [['value', returnStatement.argument] as const]
        for (const [key, value] of values) {
            if (!t.isIdentifier(value)) continue
            const state = states.get(value.name)
            if (state) {
                const setterEntry = values.find(([, candidate]) =>
                    t.isIdentifier(candidate) && candidate.name === state.setter,
                )
                returnBindings.set(key, {
                    stateName: state.name,
                    setterName: setterEntry?.[0] ?? null,
                })
                continue
            }
            const stateWithSetter = [...states.values()].find(
                (candidate) => candidate.setter === value.name,
            )
            if (stateWithSetter) {
                const matchingStateEntry = values.find(([, candidate]) =>
                    t.isIdentifier(candidate) && candidate.name === stateWithSetter.name,
                )
                if (matchingStateEntry) {
                    const previous = returnBindings.get(matchingStateEntry[0])
                    if (previous) previous.setterName = key
                }
            }
        }
        traverse(
            t.file(t.program([t.expressionStatement(t.cloneNode(returnStatement.argument, true))])),
            {
                ReferencedIdentifier(path) {
                    if (!t.isIdentifier(path.node)) return
                    const isReactive = [...states.values()].some(
                        (state) => state.name === path.node.name || state.setter === path.node.name,
                    )
                    if (!isReactive) return
                    const isDirectReturn =
                        t.isIdentifier(returnStatement.argument, { name: path.node.name }) ||
                        (path.parentPath.isObjectProperty() && path.parentKey === 'value') ||
                        (path.parentPath.isArrayExpression() &&
                            path.parentPath.node.elements.includes(path.node as t.Expression))
                    if (!isDirectReturn) {
                        unsupported(
                            hook.name,
                            'custom hook return',
                            'Reactive state must be returned directly; computed return expressions need an explicit Vue computed()',
                        )
                    }
                },
            },
        )
    }

    const lines: string[] = []
    let effectIndex = 0
    for (const statement of body) {
        if (t.isVariableDeclaration(statement)) {
            for (const declaration of statement.declarations) {
                const state = stateDeclarations.get(declaration)
                if (!state) continue
                const call = declaration.init
                if (!t.isCallExpression(call)) continue
                const hookName = getHookName(call)
                const initialValue = call.arguments[0]
                const typeArguments = call.typeParameters ?? call.typeArguments
                const typeNames = typeArguments?.params.map((parameter) => printNode(parameter))
                const typeParameter = typeNames?.length
                    ? `<${typeNames.join(', ')}${hookName === 'useRef' && initialValue && t.isNullLiteral(initialValue) ? ' | null' : ''}>`
                    : ''
                const initializer = initialValue && t.isExpression(initialValue)
                    ? printNode(transformExpression(initialValue, states, 'script', componentName))
                    : ''
                lines.push(
                    `const ${state.name} = ref${typeParameter}(${initializer});`,
                )
                vueImports.add('ref')
                if (hookName === 'useRef') {
                    diagnostics.push({
                        componentName,
                        construct: 'useRef in custom hook',
                        message: 'Mapped to Vue ref(); unlike React refs, changes to its value are reactive.',
                        severity: 'warning',
                    })
                }
            }
            const remaining = statement.declarations.filter(
                (declaration) => !stateDeclarations.has(declaration),
            )
            if (remaining.length) {
                lines.push(printNode(transformNode(
                    t.variableDeclaration(statement.kind, remaining),
                    states,
                    'script',
                    componentName,
                    false,
                    allowedHooks,
                )))
            }
            continue
        }
        if (
            t.isExpressionStatement(statement) &&
            isHookCall(statement.expression, 'useEffect')
        ) {
            const effect = transformHookCall(statement, states, componentName, effectIndex++)
            if (effect) {
                lines.push(...effect.lines)
                effect.imports.forEach((name) => vueImports.add(name))
                diagnostics.push(...effect.diagnostics)
                continue
            }
        }
        const isReturn = t.isReturnStatement(statement)
        const transformed = transformNode(
            statement,
            states,
            isReturn ? 'template' : 'script',
            componentName,
            isReturn,
            allowedHooks,
        )
        let code = printNode(transformed)
        if (isReturn && statement.argument && t.isArrayExpression(statement.argument)) {
            code = code.replace(/;\s*$/, ' as const;')
        }
        lines.push(code)
    }

    for (const state of states.values()) {
        if (!state.setter) continue
        lines.push(
            `const ${state.setter} = (nextValue: typeof ${state.name}.value | ((value: typeof ${state.name}.value) => typeof ${state.name}.value)) => { ${state.name}.value = typeof nextValue === 'function' ? nextValue(${state.name}.value) : nextValue; };`,
        )
    }
    diagnostics.push({
        componentName,
        construct: hook.name,
        message:
            'Local custom hook body was inspected and emitted as a Vue setup composable; verify its returned values and side-effect timing.',
        severity: 'warning',
    })
    const params = hook.fn.params.map((parameter) => printNode(parameter)).join(', ')
    const functionCode = `function ${hook.name}(${params}) {\n${lines.join('\n')}\n}`
    return { ...hook, states, returnBindings, code: functionCode }
}

function prepareScript(
    program: t.Program,
    component: ComponentInfo,
    customHookSources: string[],
): PreparedScript {
    if (component.isAsync) {
        for (const statement of [...component.bodyStatements, component.render]) {
            let hookName: string | null = null
            t.traverseFast(statement, (node) => {
                if (!hookName && t.isCallExpression(node)) {
                    const name = getHookName(node)
                    if (name && /^use[A-Z]/.test(name)) hookName = name
                }
            })
            if (hookName) {
                unsupported(
                    component.name,
                    hookName,
                    'React Server Components cannot use client hooks or custom hooks',
                )
            }
        }
    }

    const states = new Map<string, StateBinding>()
    const callbackDependencies = new Map<string, t.Expression[]>()
    const vueImports = new Set<string>()
    const diagnostics: ReactToVueDiagnostic[] = []
    let hasContextUse = false
    const contextDefaults = new Map<string, t.Expression>()
    const stateDeclarations: Array<{
        statement: t.VariableDeclaration
        declarator: t.VariableDeclarator
        binding: StateBinding
    }> = []

    for (const statement of program.body) {
        if (
            !t.isImportDeclaration(statement) ||
            statement.source.value !== 'react'
        ) {
            continue
        }

        for (const specifier of statement.specifiers) {
            if (
                t.isImportSpecifier(specifier) &&
                t.isIdentifier(specifier.imported) &&
                ['useState', 'useEffect', 'useCallback', 'useRef', 'useContext', 'createContext'].includes(
                    specifier.imported.name,
                ) &&
                specifier.local.name !== specifier.imported.name
            ) {
                unsupported(
                    component.name,
                    specifier.imported.name,
                    'Aliased React hooks are not supported; import the hook under its original name',
                )
            }

            if (
                t.isImportNamespaceSpecifier(specifier) &&
                specifier.local.name !== 'React'
            ) {
                unsupported(
                    component.name,
                    'React namespace import',
                    'Namespace-based hooks require the namespace to be named React',
                )
            }
        }
    }

    for (const statement of program.body) {
        const declaration = t.isExportNamedDeclaration(statement)
            ? statement.declaration
            : statement
        if (!t.isVariableDeclaration(declaration)) continue
        for (const declarator of declaration.declarations) {
            if (!t.isIdentifier(declarator.id)) continue
            const createContextCall = getCreateContextCall(declarator.init)
            const defaultValue = createContextCall?.arguments[0]
            if (defaultValue && t.isExpression(defaultValue)) {
                contextDefaults.set(declarator.id.name, defaultValue)
            }
        }
    }
    const hookImportAliases = new Map<string, string>()
    for (const statement of program.body) {
        if (!t.isImportDeclaration(statement) || statement.source.value === 'react') continue
        for (const specifier of statement.specifiers) {
            if (
                t.isImportSpecifier(specifier) &&
                t.isIdentifier(specifier.imported) &&
                /^use[A-Z]/.test(specifier.imported.name)
            ) {
                hookImportAliases.set(specifier.local.name, specifier.imported.name)
            }
        }
    }
    const customHookDeclarations = program.body
        .map(getCustomHookInfo)
        .filter((hook): hook is CustomHookSource => hook !== null)
    for (const source of customHookSources) {
        const sourceAst = parse(source, {
            sourceType: 'module',
            plugins: ['typescript', 'jsx'],
        })
        for (const statement of sourceAst.program.body) {
            const hook = getCustomHookInfo(statement)
            if (!hook) continue
            const localName = [...hookImportAliases].find(
                ([, importedName]) => importedName === hook.name,
            )?.[0]
            if (localName) {
                customHookDeclarations.push({ ...hook, name: localName })
            }
        }
    }
    const customHookNames = new Set(customHookDeclarations.map((hook) => hook.name))
    const customHooks = new Map<string, CustomHookInfo>()
    for (const hook of customHookDeclarations) {
        customHooks.set(
            hook.name,
            transformCustomHook(
                hook,
                component.name,
                vueImports,
                diagnostics,
                customHookNames,
            ),
        )
    }

    for (const statement of component.bodyStatements) {
        if (!t.isVariableDeclaration(statement)) continue

        for (const declarator of statement.declarations) {
            let hasNestedStateHook = false
            t.traverseFast(declarator, (node) => {
                if (isHookCall(node, 'useState') && node !== declarator.init) {
                    hasNestedStateHook = true
                }
            })

            if (hasNestedStateHook) {
                unsupported(
                    component.name,
                    'useState',
                    'useState must be called as the direct initializer of a two-item state declaration',
                )
            }

            const stateBinding = getStateBinding(declarator, component.name)
            const refBinding = getRefBinding(declarator, component.name)
            const binding = stateBinding ?? refBinding

            if (binding) {
                if (
                    states.has(binding.name) ||
                    (binding.setter && [...states.values()].some(
                        (state) => state.setter === binding.setter,
                    ))
                ) {
                    unsupported(
                        component.name,
                        stateBinding ? 'useState' : 'useRef',
                        'State and ref identifiers must be unique',
                    )
                }

                states.set(binding.name, binding)
                stateDeclarations.push({
                    statement,
                    declarator,
                    binding,
                })
            }
            if (
                t.isCallExpression(declarator.init) &&
                t.isIdentifier(declarator.init.callee) &&
                customHooks.has(declarator.init.callee.name)
            ) {
                const customHook = customHooks.get(declarator.init.callee.name)!
                if (t.isLVal(declarator.id)) {
                    for (const [returnKey, returned] of customHook.returnBindings) {
                        const valueAlias = getPatternIdentifier(declarator.id, returnKey)
                        if (!valueAlias) continue
                        const setterAlias = returned.setterName
                            ? getPatternIdentifier(declarator.id, returned.setterName)
                            : null
                        states.set(valueAlias.name, {
                            name: valueAlias.name,
                            setter: setterAlias?.name ?? '',
                        })
                    }
                }
            }
            t.traverseFast(declarator, (node) => {
                if (isHookCall(node, 'useContext')) hasContextUse = true
            })
        }
    }
    t.traverseFast(component.render, (node) => {
        if (isHookCall(node, 'useContext')) hasContextUse = true
    })
    if (hasContextUse) {
        vueImports.add('inject')
        diagnostics.push({
            componentName: component.name,
            construct: 'useContext',
            message:
                'Mapped to inject() using the context variable name as a string key; convert the matching React Provider to provide() with the same key.',
            severity: 'warning',
        })
    }

    const lines: string[] = []
    let effectIndex = 0

    for (const statement of component.bodyStatements) {
        if (
            t.isVariableDeclaration(statement) &&
            statement.declarations.length === 1
        ) {
            const declarator = statement.declarations[0]

            if (
                t.isIdentifier(declarator?.id) &&
                declarator?.init &&
                isHookCall(declarator?.init, 'useCallback') &&
                t.isArrayExpression(declarator?.init.arguments[1])
            ) {
                callbackDependencies.set(
                    declarator?.id.name,
                    declarator?.init.arguments[1].elements.filter(
                        (element): element is t.Expression =>
                            element !== null && !t.isSpreadElement(element),
                    ),
                )
            }

            if (
                t.isIdentifier(declarator?.id) &&
                declarator?.init &&
                isHookCall(declarator.init, 'useCallback')
            ) {
                const callback = declarator.init.arguments[0]

                if (
                    !callback ||
                    t.isSpreadElement(callback) ||
                    (!t.isArrowFunctionExpression(callback) &&
                        !t.isFunctionExpression(callback))
                ) {
                    unsupported(
                        component.name,
                        'useCallback',
                        'Expected a function as the first argument',
                    )
                }

                const dependencies = declarator.init.arguments[1]

                if (
                    dependencies &&
                    (!t.isArrayExpression(dependencies) ||
                        dependencies.elements.some(
                            (element) => element === null || t.isSpreadElement(element),
                        ))
                ) {
                    unsupported(
                        component.name,
                        'useCallback dependencies',
                        'Dependency lists must be static arrays without holes or spread elements',
                    )
                }

                const transformedCallback = transformExpression(
                    callback as t.Expression,
                    states,
                    'script',
                    component.name,
                    false,
                    customHookNames,
                )

                lines.push(
                    `const ${declarator.id.name} = ${printNode(transformedCallback)};`,
                )

                diagnostics.push({
                    componentName: component.name,
                    construct: 'useCallback',
                    message:
                        'Converted to a regular function; Vue does not require memoization for render stability.',
                    severity: 'warning',
                })

                continue
            }
        }

        if (
            t.isExpressionStatement(statement) &&
            isHookCall(statement.expression, 'useEffect') &&
            statement.expression.arguments[1] &&
            t.isArrayExpression(statement.expression.arguments[1])
        ) {
            statement.expression.arguments[1] = t.arrayExpression(
                statement.expression.arguments[1].elements.flatMap((element) => {
                    if (
                        element &&
                        t.isIdentifier(element) &&
                        callbackDependencies.has(element.name)
                    ) {
                        return callbackDependencies.get(element.name)!
                    }

                    return element ? [element] : []
                }),
            )
        }

        const effect = transformHookCall(
            statement,
            states,
            component.name,
            effectIndex,
        )

        if (effect) {
            lines.push(...effect.lines)
            effect.imports.forEach((name) => vueImports.add(name))
            diagnostics.push(...effect.diagnostics)
            effectIndex += 1
            continue
        }

        if (t.isVariableDeclaration(statement)) {
            for (const declarator of statement.declarations) {
                const stateDeclaration = stateDeclarations.find(
                    (candidate) => candidate.declarator === declarator,
                )

                if (stateDeclaration) {
                    const call = declarator.init
                    const hookCall = t.isCallExpression(call) ? call : null

                    if (hookCall && getHookName(hookCall) === 'useRef') {
                        const initialValue = hookCall.arguments[0]
                        const typeArguments = hookCall.typeParameters ?? hookCall.typeArguments
                        const typeNames = typeArguments?.params.map((parameter) => printNode(parameter))
                        const typeParameter = typeNames?.length
                            ? `<${typeNames.join(', ')}${initialValue && t.isNullLiteral(initialValue) ? ' | null' : ''}>`
                            : ''
                        const initializer = initialValue && t.isExpression(initialValue)
                            ? printNode(transformExpression(
                                initialValue,
                                states,
                                'script',
                                component.name,
                                false,
                                customHookNames,
                            ))
                            : ''
                        lines.push(
                            `const ${stateDeclaration.binding.name} = ref${typeParameter}(${initializer});`,
                        )
                        vueImports.add('ref')
                        diagnostics.push({
                            componentName: component.name,
                            construct: 'useRef',
                            message:
                                'Mapped to Vue ref(); unlike React refs, changes to its value are reactive.',
                            severity: 'warning',
                        })
                        continue
                    }

                    if (!hookCall || getHookName(hookCall) !== 'useState') {
                        continue
                    }

                    const initialValue = hookCall.arguments[0]

                    if (!initialValue || !t.isExpression(initialValue)) {
                        unsupported(
                            component.name,
                            'useState',
                            'State initializer must be a single expression',
                        )
                    }

                    const initializer =
                        t.isArrowFunctionExpression(initialValue) ||
                        t.isFunctionExpression(initialValue)
                            ? t.isBlockStatement(initialValue.body)
                                ? initialValue.body.body.find(
                                    (node) =>
                                        t.isReturnStatement(node) &&
                                        node.argument,
                                )?.type === 'ReturnStatement'
                                    ? (
                                        initialValue.body.body.find(
                                            (node) =>
                                                t.isReturnStatement(node),
                                        ) as t.ReturnStatement
                                    ).argument as t.Expression
                                    : null
                                : initialValue.body
                            : initialValue

                    if (!initializer) {
                        unsupported(
                            component.name,
                            'lazy useState initializer',
                            'Lazy initializers must return an expression directly',
                        )
                    }

                    const stateTypeArguments =
                        hookCall.typeParameters ?? hookCall.typeArguments
                    const stateTypeParameter = stateTypeArguments
                        ? `<${stateTypeArguments.params
                            .map((parameter) => printNode(parameter))
                            .join(', ')}>`
                        : ''

                    lines.push(
                        `const ${stateDeclaration.binding.name} = ref${stateTypeParameter}(${printNode(
                            transformExpression(
                                initializer,
                                states,
                                'script',
                                component.name,
                                false,
                                customHookNames,
                            ),
                        )});`,
                    )
                    vueImports.add('ref')
                    continue
                }

                let unsupportedHook: string | null = null
                t.traverseFast(declarator, (node) => {
                    const hookName = getHookName(node)

                    if (
                        hookName &&
                        /^use[A-Z]/.test(hookName) &&
                        !customHookNames.has(hookName) &&
                        !['useState', 'useEffect', 'useCallback', 'useRef', 'useContext'].includes(hookName)
                    ) {
                        unsupportedHook = hookName
                    }
                })

                if (unsupportedHook) {
                    unsupported(
                        component.name,
                        unsupportedHook,
                        'No Vue equivalent is available in this converter yet',
                    )
                }
            }

            const remaining = statement.declarations.filter(
                (declarator) =>
                    !stateDeclarations.some(
                        (candidate) => candidate.declarator === declarator,
                    ),
            )

            if (remaining.length > 0) {
                const transformed = t.variableDeclaration(
                    statement.kind,
                    remaining.flatMap((declarator) => {
                        if (isHookCall(declarator.init, 'useContext')) {
                            const context = declarator.init.arguments[0]
                            if (
                                declarator.init.arguments.length !== 1 ||
                                !context ||
                                !t.isIdentifier(context) ||
                                !t.isIdentifier(declarator.id)
                            ) {
                                unsupported(
                                    component.name,
                                    'useContext',
                                    'Expected `const value = useContext(ContextName)`',
                                )
                            }
                            const args: t.Expression[] = [t.stringLiteral(context.name)]
                            const fallback = contextDefaults.get(context.name)
                            if (fallback) {
                                args.push(t.cloneNode(fallback))
                            }
                            return [t.variableDeclarator(
                                t.cloneNode(declarator.id),
                                t.callExpression(t.identifier('inject'), args),
                            )]
                        }
                        const transformed = transformNode(
                            t.variableDeclaration(
                                statement.kind,
                                [declarator],
                            ),
                            states,
                            'script',
                            component.name,
                            false,
                            customHookNames,
                        )

                        return t.isVariableDeclaration(transformed)
                            ? transformed.declarations
                            : []
                    }),
                )
                lines.push(printNode(transformed))
            }

            continue
        }

        if (t.isExpressionStatement(statement)) {
            let unsupportedHook: string | null = null
            t.traverseFast(statement, (node) => {
                const hookName = getHookName(node)

                if (
                    hookName &&
                    /^use[A-Z]/.test(hookName) &&
                    !customHookNames.has(hookName) &&
                    !['useRef', 'useContext'].includes(hookName)
                ) {
                    unsupportedHook = hookName
                }
            })

            if (unsupportedHook) {
                unsupported(
                    component.name,
                    unsupportedHook,
                    'No Vue equivalent is available in this converter yet',
                )
            }
        }

        lines.push(
            printNode(
                transformNode(
                    statement,
                    states,
                    'script',
                    component.name,
                    false,
                    customHookNames,
                ),
            ),
        )
    }

    const declarations = program.body
        .filter((statement) => {
            if (
                t.isExportDefaultDeclaration(statement) &&
                (
                    (t.isIdentifier(statement.declaration) &&
                        statement.declaration.name === component.name) ||
                    (t.isFunctionDeclaration(statement.declaration) &&
                        statement.declaration.id?.name === component.name) ||
                    component.name === 'Component'
                )
            ) {
                return false
            }

            const declaration = t.isExportNamedDeclaration(statement)
                ? statement.declaration
                : statement
            if (
                t.isFunctionDeclaration(declaration) &&
                declaration.id?.name === component.name
            ) {
                return false
            }

            if (
                t.isVariableDeclaration(declaration) &&
                declaration.declarations.some(
                    (declaration) =>
                        t.isIdentifier(declaration.id) &&
                        declaration.id.name === component.name,
                )
            ) {
                return false
            }

            return true
        })
        .flatMap((statement) => {
            const hookSource = getCustomHookInfo(statement)
            if (hookSource) {
                const converted = customHooks.get(hookSource.name)
                return converted ? [converted.code] : []
            }

            if (
                t.isImportDeclaration(statement) &&
                isReactImport(statement)
            ) {
                const specifiers = statement.specifiers.filter(
                    (specifier) =>
                        !t.isImportDefaultSpecifier(specifier) &&
                        !t.isImportNamespaceSpecifier(specifier) &&
                        !(
                            t.isImportSpecifier(specifier) &&
                            t.isIdentifier(specifier.imported) &&
                            ['useState', 'useEffect', 'useCallback', 'useRef', 'useContext', 'createContext'].includes(
                                specifier.imported.name,
                            )
                        ),
                )

                if (specifiers.length === 0) {
                    return []
                }

                const importDeclaration = t.importDeclaration(
                    specifiers,
                    statement.source,
                )
                importDeclaration.importKind = statement.importKind
                return [printNode(importDeclaration)]
            }

            if (t.isImportDeclaration(statement)) {
                const specifiers = statement.specifiers.filter(
                    (specifier) =>
                        !(
                            t.isImportSpecifier(specifier) &&
                            customHookNames.has(specifier.local.name)
                        ),
                )
                if (specifiers.length === 0) return []
                const importDeclaration = t.importDeclaration(
                    specifiers,
                    statement.source,
                )
                importDeclaration.importKind = statement.importKind
                return [printNode(importDeclaration)]
            }

            const declaration = t.isExportNamedDeclaration(statement)
                ? statement.declaration
                : statement
            if (t.isVariableDeclaration(declaration)) {
                let changed = false
                const converted = t.cloneNode(declaration, true)
                for (const declarator of converted.declarations) {
                    if (!t.isIdentifier(declarator.id)) continue
                    if (!getCreateContextCall(declarator.init)) continue
                    declarator.init = t.stringLiteral(declarator.id.name)
                    changed = true
                }
                if (changed) {
                    return [printNode(converted)]
                }
            }

            if (
                t.isExportNamedDeclaration(statement) &&
                statement.declaration
            ) {
                return [printNode(statement.declaration)]
            }

            return [printNode(statement)]
        })
    const localCustomHookNames = new Set(
        program.body
            .map(getCustomHookInfo)
            .filter((hook): hook is CustomHookSource => hook !== null)
            .map((hook) => hook.name),
    )
    declarations.push(
        ...[...customHooks.values()]
            .filter((hook) => !localCustomHookNames.has(hook.name))
            .map((hook) => hook.code),
    )

    const parameterName = component.parameter
    let propsDeclaration: string | null = null

    if (parameterName && t.isObjectPattern(parameterName)) {
        const typeParameter = component.propsTypeName
            ? `<${component.propsTypeName}>`
            : ''

        const properties = parameterName.properties
            .map((property) => printNode(property))
            .join(', ')
        propsDeclaration =
            `const { ${properties} } = defineProps${typeParameter}();`
    } else if (parameterName && t.isIdentifier(parameterName)) {
        const typeParameter = component.propsTypeName
            ? `<${component.propsTypeName}>`
            : ''

        propsDeclaration =
            `const ${parameterName.name} = defineProps${typeParameter}();`
    } else if (component.propsTypeName) {
        propsDeclaration =
            `const props = defineProps<${component.propsTypeName}>();`
    }

    const content = [
        vueImports.size > 0
            ? `import { ${[...vueImports].join(', ')} } from 'vue';`
            : null,
        ...declarations,
        propsDeclaration,
        ...lines,
    ].filter(Boolean)

    return {
        code: `<script setup lang="ts">\n${content.join('\n\n')}\n</script>`,
        states,
        diagnostics,
        customHookNames,
    }
}

export function convertReactToVue(
    reactSource: string,
    options: ReactToVueOptions = {},
): ReactToVueResult {
    const ast = parse(reactSource, {
        sourceType: 'module',
        plugins: ['typescript', 'jsx'],
    })
    const component = getComponent(ast.program)
    const hasUseClientDirective = ast.program.directives.some(
        (directive) => directive.value.value === 'use client',
    )
    const hasUseServerDirective = ast.program.directives.some(
        (directive) => directive.value.value === 'use server',
    )
    if (hasUseServerDirective) {
        unsupported(
            component.name,
            "'use server'",
            'Server action modules are not React component modules and cannot be converted as components',
        )
    }
    if (hasUseClientDirective && component.isAsync) {
        unsupported(
            component.name,
            "'use client'",
            'Client components cannot be async Server Components',
        )
    }
    const props = getProps(ast.program, component.propsTypeName)
    const name = options.componentName ?? component.name
    let script: PreparedScript
    let template: string

    try {
        script = prepareScript(
            ast.program,
            component,
            options.customHookSources ?? [],
        )
        if (hasUseClientDirective) {
            script.diagnostics.push({
                componentName: component.name,
                construct: "'use client'",
                message:
                    'The React client boundary has no Vue equivalent; the generated SFC remains a regular Vue component.',
                severity: 'warning',
            })
        }
        template = transformElement(
            component.render,
            script.states,
            component.name,
            1,
        )
    } catch (error) {
        if (error instanceof ReactToVueConversionError) {
            throw error
        }

        throw new ReactToVueConversionError([
            {
                componentName: component.name,
                construct: 'React component',
                message:
                    error instanceof Error ? error.message : String(error),
                severity: 'error',
            },
        ])
    }

    return {
        code: `${script.code}\n\n<template>\n  ${template}\n</template>`,
        componentName: name,
        props,
        emits: [],
        diagnostics: script.diagnostics,
    }
}

export type {
    ReactToVueDiagnostic,
    ReactToVueOptions,
    ReactToVueResult,
} from './types.js'
export { ReactToVueConversionError } from './hooks/unsupported.js'
