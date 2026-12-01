import * as t from '@babel/types'
import type { NodePath, Visitor } from '@babel/traverse'
import { traverse } from '../../utils/babel.js'
import { unsupported } from './hooks/unsupported.js'
import { getHookName, type StateBinding } from './hooks/use-state.js'
import { generate } from '../../utils/babel.js'

export type ExpressionMode = 'script' | 'template'

export function printNode(node: t.Node): string {
    return generate(node, {
        comments: false,
        retainLines: false,
        concise: false,
    }).code
}

export function stateReference(
    name: string,
    mode: ExpressionMode,
): t.Expression {
    return mode === 'script'
        ? t.memberExpression(t.identifier(name), t.identifier('value'))
        : t.identifier(name)
}

export function transformNode(
    node: t.Node,
    states: Map<string, StateBinding>,
    mode: ExpressionMode,
    componentName: string,
    allowSetterReferences = false,
    allowedHooks: ReadonlySet<string> = new Set(),
): t.Node {
    const clone = t.cloneNode(node, true)
    const file = t.file(
        t.program([
            t.isStatement(clone)
                ? clone
                : t.expressionStatement(clone as t.Expression),
        ]),
    )

    // Keep native optional chaining; both target frameworks support it.
    if (states.size === 0) {
        t.traverseFast(clone, (candidate) => {
            const hookName = getHookName(candidate)
            if (
                hookName &&
                /^use[A-Z]/.test(hookName) &&
                !allowedHooks.has(hookName) &&
                !['useState', 'useEffect', 'useCallback', 'useRef', 'useContext'].includes(hookName)
            ) {
                unsupported(
                    componentName,
                    hookName,
                    'No Vue equivalent is available in this converter yet',
                )
            }
        })
    }

    const visitor: Visitor = {
        CallExpression(path: NodePath<t.CallExpression>) {
            const hookName = getHookName(path.node)

            if (hookName === 'useCallback') {
                const { arguments: args } = path.node

                if (
                    args.length === 0 ||
                    args.length > 2 ||
                    t.isSpreadElement(args[0]) ||
                    (!t.isArrowFunctionExpression(args[0]) &&
                        !t.isFunctionExpression(args[0]))
                ) {
                    unsupported(
                        componentName,
                        'useCallback',
                        'Expected a function as the first argument and an optional dependency array as the second argument',
                    )
                }

                if (
                    args.length === 2 &&
                    (!t.isArrayExpression(args[1]) ||
                        args[1].elements.some(
                            (element) => element === null || t.isSpreadElement(element),
                        ))
                ) {
                    unsupported(
                        componentName,
                        'useCallback dependencies',
                        'Dependency lists must be static arrays without holes or spread elements',
                    )
                }

                path.replaceWith(args[0] as t.Expression)
                path.skip()
                return
            }

            if (
                hookName &&
                /^use[A-Z]/.test(hookName) &&
                !allowedHooks.has(hookName) &&
                !['useState', 'useEffect', 'useCallback', 'useContext'].includes(hookName)
            ) {
                unsupported(
                    componentName,
                    hookName,
                    'No Vue equivalent is available in this converter yet',
                )
            }

            const { callee, arguments: args } = path.node
            if (hookName === 'useContext') {
                const context = args[0]
                if (
                    args.length !== 1 ||
                    !context ||
                    !t.isIdentifier(context)
                ) {
                    unsupported(
                        componentName,
                        'useContext',
                        'Expected one locally named React context',
                    )
                }
                path.replaceWith(
                    t.callExpression(t.identifier('inject'), [
                        t.stringLiteral(context.name),
                    ]),
                )
                path.skip()
                return
            }
            if (
                !t.isIdentifier(callee) ||
                ![...states.values()].some((state) => state.setter === callee.name)
            ) return

            const binding = [...states.values()].find(
                (state) => state.setter === callee.name,
            )
            if (!binding || args.length !== 1 || t.isSpreadElement(args[0])) {
                unsupported(
                    componentName,
                    callee.name,
                    'State setters with anything other than one argument cannot be converted',
                )
            }

            const argument = transformExpression(
                args[0] as t.Expression,
                states,
                mode,
                componentName,
            )
            const right =
                t.isArrowFunctionExpression(argument) ||
                t.isFunctionExpression(argument)
                    ? t.callExpression(argument, [stateReference(binding.name, mode)])
                    : argument
            path.replaceWith(
                t.assignmentExpression(
                    '=',
                    stateReference(binding.name, mode) as t.LVal,
                    right,
                ),
            )
            path.skip()
        },

        AssignmentExpression(path) {
            if (t.isIdentifier(path.node.left) && states.has(path.node.left.name)) {
                path.node.left = stateReference(path.node.left.name, mode) as t.LVal
                path.get('left').skip()
            }
        },

        MemberExpression(path: NodePath<t.MemberExpression>) {
            if (
                t.isIdentifier(path.node.object) &&
                t.isIdentifier(path.node.property, { name: 'current' }) &&
                states.get(path.node.object.name)?.setter === ''
            ) {
                path.replaceWith(stateReference(path.node.object.name, mode))
                path.skip()
            }
        },

        UpdateExpression(path) {
            if (
                t.isIdentifier(path.node.argument) &&
                states.has(path.node.argument.name)
            ) {
                path.node.argument = stateReference(path.node.argument.name, mode)
                path.get('argument').skip()
            }
        },

        ReferencedIdentifier(path) {
            const name = path.node.name
            const binding = states.get(name)
            if (binding) {
                path.replaceWith(stateReference(name, mode))
                path.skip()
                return
            }
            if ([...states.values()].some((state) => state.setter === name)) {
                if (allowSetterReferences) return
                unsupported(
                    componentName,
                    name,
                    'Passing a React state setter as a callback is not supported; wrap it in an event handler',
                )
            }
        },
    }

    traverse(file, visitor)

    return t.isFile(clone) ? clone : file.program.body[0] as t.Node
}

export function transformExpression(
    expression: t.Expression,
    states: Map<string, StateBinding>,
    mode: ExpressionMode,
    componentName: string,
    allowSetterReferences = false,
    allowedHooks: ReadonlySet<string> = new Set(),
): t.Expression {
    const transformed = transformNode(
        expression,
        states,
        mode,
        componentName,
        allowSetterReferences,
        allowedHooks,
    )
    return t.isExpressionStatement(transformed)
        ? transformed.expression
        : transformed as t.Expression
}