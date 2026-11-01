import * as t from '@babel/types'
import { printNode, transformExpression, transformNode } from '../expressions.js'
import type { ReactToVueDiagnostic } from '../types.js'
import { unsupported } from './unsupported.js'
import { isHookCall, type StateBinding } from './use-state.js'

export function isUseCallbackCall(
    node: t.Node | null | undefined,
): node is t.CallExpression {
    return isHookCall(node, 'useCallback')
}

export function transformUseCallbackCall(
    statement: t.Statement,
    states: Map<string, StateBinding>,
    componentName: string,
    callbackIndex: number,
): {
    lines: string[]
    imports: string[]
    diagnostics: ReactToVueDiagnostic[]
} | null {
    if (!t.isVariableDeclaration(statement)) {
        return null
    }

    if (statement.declarations.length !== 1) {
        return null
    }

    const declaration = statement.declarations[0]

    if (
        !t.isVariableDeclarator(declaration) ||
        !t.isIdentifier(declaration.id) ||
        !declaration.init ||
        !isUseCallbackCall(declaration.init)
    ) {
        return null
    }

    const call = declaration.init
    const callback = call.arguments[0]
    const dependencies = call.arguments[1]

    if (
        !callback ||
        t.isSpreadElement(callback) ||
        (!t.isArrowFunctionExpression(callback) &&
            !t.isFunctionExpression(callback))
    ) {
        unsupported(
            componentName,
            'useCallback',
            'Expected a callback function as the first argument',
        )
    }

    if (call.arguments.length > 2) {
        unsupported(
            componentName,
            'useCallback',
            'useCallback accepts only a callback and an optional dependency list',
        )
    }

    if (
        dependencies &&
        (!t.isArrayExpression(dependencies) ||
            dependencies.elements.some(
                (element) => element === null || t.isSpreadElement(element),
            ))
    ) {
        unsupported(
            componentName,
            'useCallback dependencies',
            'Dependency lists must be static arrays without holes or spread elements',
        )
    }

    const functionName = declaration.id.name

    const transformedCallback = transformExpression(
        callback,
        states,
        'script',
        componentName,
    )

    const callbackCode = printNode(transformedCallback)

    const lines: string[] = [
        `const ${functionName} = ${callbackCode};`,
    ]

    const diagnostics: ReactToVueDiagnostic[] = []

    if (dependencies) {
        diagnostics.push({
            componentName,
            construct: 'useCallback with dependencies',
            message:
                'Dependency list was removed: Vue functions are stable between renders and reactive dependencies are read at call time.',
            severity: 'warning',
        })
    } else {
        diagnostics.push({
            componentName,
            construct: 'useCallback without dependencies',
            message:
                'Converted to a regular function; Vue does not require memoization for render stability.',
            severity: 'warning',
        })
    }

    return {
        lines,
        imports: [],
        diagnostics,
    }
}