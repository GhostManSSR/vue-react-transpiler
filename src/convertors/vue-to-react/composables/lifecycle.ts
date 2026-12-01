import * as t from '@babel/types'

const unmountHooks = new Set(['onUnmounted', 'onBeforeUnmount'])
const mountHooks = new Set(['onMounted'])

function containsReturnStatement(node: t.Node): boolean {
    let containsReturn = false
    t.traverseFast(node, (candidate) => {
        if (t.isReturnStatement(candidate)) containsReturn = true
    })
    return containsReturn
}

function createEffectCallback(
    callback: t.ArrowFunctionExpression | t.FunctionExpression,
): t.ArrowFunctionExpression {
    if (
        t.isBlockStatement(callback.body) &&
        !containsReturnStatement(callback.body)
    ) {
        return t.arrowFunctionExpression(
            [],
            t.cloneNode(callback.body, true),
        )
    }
    return t.arrowFunctionExpression(
        [],
        t.blockStatement([
            t.expressionStatement(
                t.callExpression(t.cloneNode(callback, true), []),
            ),
        ]),
    )
}

function createUnmountCallback(
    callback: t.ArrowFunctionExpression | t.FunctionExpression,
): t.ArrowFunctionExpression {
    if (t.isBlockStatement(callback.body)) {
        return t.arrowFunctionExpression(
            [],
            t.cloneNode(callback.body, true),
        )
    }
    const expression = t.cloneNode(callback.body, true) as t.Expression
    return t.arrowFunctionExpression(
        [],
        t.isCallExpression(expression)
            ? expression
            : t.blockStatement([t.expressionStatement(expression)]),
    )
}

export function convertLifecycle(
    hookName: string,
    callback: t.Node | null | undefined,
    componentName: string,
    lifecycleIndex: number,
): t.Statement[] {
    if (
        !callback ||
        t.isSpreadElement(callback) ||
        (!t.isArrowFunctionExpression(callback) &&
            !t.isFunctionExpression(callback))
    ) {
        throw new Error(`${componentName}: ${hookName} - expected a callback function`)
    }
    if (callback.async || callback.params.length > 0) {
        throw new Error(`${componentName}: ${hookName} - async callbacks and callback parameters are not supported`)
    }
    if (hookName === 'onUpdated') {
        const ready = `__updatedReady${lifecycleIndex}`
        const updatedCallback = createEffectCallback(callback)
        const updatedBody = t.isBlockStatement(updatedCallback.body)
            ? [...updatedCallback.body.body]
            : [t.expressionStatement(updatedCallback.body as t.Expression)]
        return [
            t.variableDeclaration('const', [
                t.variableDeclarator(
                    t.identifier(ready),
                    t.callExpression(
                        t.memberExpression(t.identifier('React'), t.identifier('useRef')),
                        [t.booleanLiteral(false)],
                    ),
                ),
            ]),
            t.expressionStatement(
                t.callExpression(
                    t.memberExpression(t.identifier('React'), t.identifier('useEffect')),
                    [
                        t.arrowFunctionExpression(
                            [],
                            t.blockStatement([
                                t.ifStatement(
                                    t.unaryExpression(
                                        '!',
                                        t.memberExpression(t.identifier(ready), t.identifier('current')),
                                    ),
                                    t.blockStatement([
                                        t.expressionStatement(
                                            t.assignmentExpression(
                                                '=',
                                                t.memberExpression(t.identifier(ready), t.identifier('current')),
                                                t.booleanLiteral(true),
                                            ),
                                        ),
                                        t.returnStatement(),
                                    ]),
                                ),
                                ...updatedBody,
                            ]),
                        ),
                    ],
                ),
            ),
        ]
    }
    const effect = unmountHooks.has(hookName)
        ? t.arrowFunctionExpression(
            [],
            hookName === 'onUnmounted'
                ? t.callExpression(
                    t.identifier('queueMicrotask'),
                    [createUnmountCallback(callback)],
                )
                : createUnmountCallback(callback),
        )
        : createEffectCallback(callback)
    const dependencies = mountHooks.has(hookName) || unmountHooks.has(hookName)
        ? t.arrayExpression([])
        : null
    const args = dependencies ? [effect, dependencies] : [effect]
    return [
        t.expressionStatement(
            t.callExpression(
                t.memberExpression(t.identifier('React'), t.identifier('useEffect')),
                args,
            ),
        ),
    ]
}
