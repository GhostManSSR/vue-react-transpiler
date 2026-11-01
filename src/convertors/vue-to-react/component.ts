import * as t from '@babel/types'
import type { EmitInfo, PropInfo } from '../../types.js'
import {
    eventNameToReactProp,
    parseAndTransformTemplate,
} from './template.js'
import type { ComposableState } from './composables/types.js'

import { generate } from '../../utils/babel.js'

function createPropsInterface(
    componentName: string,
    props: PropInfo[],
    emitInfo: EmitInfo | null,
): t.TSInterfaceDeclaration {
    const propMembers = props.map((prop) => {
        const member = t.tsPropertySignature(
            t.identifier(prop.name),
            t.tsTypeAnnotation(prop.type),
        )

        member.optional = prop.optional

        return member
    })

    const emitMembers = (emitInfo?.events ?? []).map((eventName) => {
        const callbackType = t.tsFunctionType(
            null,
            [],
            t.tsTypeAnnotation(t.tsVoidKeyword()),
        )

        const member = t.tsPropertySignature(
            t.identifier(eventNameToReactProp(eventName)),
            t.tsTypeAnnotation(callbackType),
        )

        member.optional = true

        return member
    })

    return t.tsInterfaceDeclaration(
        t.identifier(`${componentName}Props`),
        null,
        [],
        t.tsInterfaceBody([
            ...propMembers,
            ...emitMembers,
        ]),
    )
}

function getUseEffectCall(statement: t.Statement): t.CallExpression | null {
    if (!t.isExpressionStatement(statement) || !t.isCallExpression(statement.expression)) {
        return null
    }
    const call = statement.expression
    return t.isMemberExpression(call.callee) &&
        t.isIdentifier(call.callee.object, { name: 'React' }) &&
        t.isIdentifier(call.callee.property, { name: 'useEffect' })
        ? call
        : null
}

function getEffectCallback(
    call: t.CallExpression,
): t.ArrowFunctionExpression | null {
    const callback = call.arguments[0]
    return callback && !t.isSpreadElement(callback) &&
        t.isArrowFunctionExpression(callback)
        ? callback
        : null
}

function hasCleanupAssignment(
    node: t.Node,
    cleanupName: string,
    runnerName: string,
): boolean {
    let found = false
    t.traverseFast(node, (candidate) => {
        if (
            t.isAssignmentExpression(candidate) &&
            t.isIdentifier(candidate.left, { name: cleanupName }) &&
            t.isCallExpression(candidate.right) &&
            t.isIdentifier(candidate.right.callee, { name: runnerName }) &&
            candidate.right.arguments.length === 0
        ) {
            found = true
        }
    })
    return found
}

function hasIdentifier(node: t.Node, name: string): boolean {
    let found = false
    t.traverseFast(node, (candidate) => {
        if (t.isIdentifier(candidate, { name })) found = true
    })
    return found
}

function isCleanupInvocation(
    statement: t.Statement | undefined,
    cleanupName: string,
): boolean {
    if (!statement) {
        return false
    }
    if (
        t.isExpressionStatement(statement) &&
        (t.isCallExpression(statement.expression) ||
            t.isOptionalCallExpression(statement.expression))
    ) {
        return t.isIdentifier(statement.expression.callee, { name: cleanupName })
    }
    if (
        t.isIfStatement(statement) &&
        t.isIdentifier(statement.test, { name: cleanupName }) &&
        t.isExpressionStatement(statement.consequent)
    ) {
        const call = statement.consequent.expression
        return (t.isCallExpression(call) || t.isOptionalCallExpression(call)) &&
            t.isIdentifier(call.callee, { name: cleanupName })
    }
    return false
}

function isCleanupAssignment(
    statement: t.Statement | undefined,
    cleanupName: string,
): boolean {
    return Boolean(
        statement &&
        t.isExpressionStatement(statement) &&
        t.isAssignmentExpression(statement.expression) &&
        t.isIdentifier(statement.expression.left, { name: cleanupName }),
    )
}

function optimizeGeneratedEffectGroups(
    statements: t.Statement[],
): t.Statement[] {
    const consumed = new Set<number>()
    const replacements = new Map<number, t.Statement>()

    statements.forEach((runnerStatement, runnerIndex) => {
        if (!t.isVariableDeclaration(runnerStatement)) return
        for (const runnerDeclaration of runnerStatement.declarations) {
            if (
                !t.isIdentifier(runnerDeclaration.id) ||
                !/^__runEffect\d+$/.test(runnerDeclaration.id.name) ||
                !runnerDeclaration.init ||
                !t.isArrowFunctionExpression(runnerDeclaration.init) ||
                !t.isBlockStatement(runnerDeclaration.init.body)
            ) {
                continue
            }

            const suffix = runnerDeclaration.id.name.slice('__runEffect'.length)
            const cleanupName = `__cleanupEffect${suffix}`
            const readyName = `__watchReady${suffix}`
            const runnerName = runnerDeclaration.id.name
            const runnerBody = runnerDeclaration.init.body.body
            const cleanupReturn = runnerBody.at(-1)
            if (!cleanupReturn || !t.isReturnStatement(cleanupReturn) ||
                !cleanupReturn.argument ||
                (!t.isArrowFunctionExpression(cleanupReturn.argument) &&
                    !t.isFunctionExpression(cleanupReturn.argument))) {
                continue
            }

            const cleanupIndex = statements.findIndex((statement) =>
                t.isVariableDeclaration(statement) &&
                statement.declarations.some(
                    (declaration) =>
                        t.isIdentifier(declaration.id, { name: cleanupName }),
                ),
            )
            const readyIndex = statements.findIndex((statement) =>
                t.isVariableDeclaration(statement) &&
                statement.declarations.some(
                    (declaration) =>
                        t.isIdentifier(declaration.id, { name: readyName }),
                ),
            )
            if (cleanupIndex < 0 || readyIndex < 0) continue

            const mountIndex = statements.findIndex((statement) => {
                const call = getUseEffectCall(statement)
                const callback = call && getEffectCallback(call)
                return Boolean(
                    call &&
                    callback &&
                    t.isArrayExpression(call.arguments[1]) &&
                    call.arguments[1].elements.length === 0 &&
                    t.isBlockStatement(callback.body) &&
                    callback.body.body.length === 1 &&
                    hasCleanupAssignment(callback.body, cleanupName, runnerName),
                )
            })
            const watchIndex = statements.findIndex((statement) => {
                const call = getUseEffectCall(statement)
                const callback = call && getEffectCallback(call)
                return Boolean(
                    call &&
                    callback &&
                    t.isArrayExpression(call.arguments[1]) &&
                    call.arguments[1].elements.length > 0 &&
                    t.isBlockStatement(callback.body) &&
                    hasCleanupAssignment(callback.body, cleanupName, runnerName) &&
                    callback.body.body.length === 3 &&
                    t.isIfStatement(callback.body.body[0]) &&
                    hasIdentifier(callback.body.body[0], readyName) &&
                    isCleanupInvocation(callback.body.body[1], cleanupName) &&
                    isCleanupAssignment(callback.body.body[2], cleanupName),
                )
            })
            const unmountIndex = statements.findIndex((statement) => {
                const call = getUseEffectCall(statement)
                const callback = call && getEffectCallback(call)
                return Boolean(
                    call &&
                    callback &&
                    t.isArrayExpression(call.arguments[1]) &&
                    call.arguments[1].elements.length === 0 &&
                    t.isCallExpression(callback.body) &&
                    t.isIdentifier(callback.body.callee, { name: 'queueMicrotask' }) &&
                    callback.body.arguments.length === 1 &&
                    t.isArrowFunctionExpression(callback.body.arguments[0]) &&
                    t.isBlockStatement(callback.body.arguments[0].body) &&
                    callback.body.arguments[0].body.body.length === 1 &&
                    isCleanupInvocation(
                        callback.body.arguments[0].body.body[0],
                        cleanupName,
                    ),
                )
            })
            if (
                mountIndex < 0 ||
                watchIndex < 0 ||
                unmountIndex < 0 ||
                new Set([runnerIndex, cleanupIndex, readyIndex, mountIndex, watchIndex, unmountIndex]).size !== 6
            ) {
                continue
            }

            const watchCall = getUseEffectCall(statements[watchIndex]!)
            if (!watchCall || !t.isArrayExpression(watchCall.arguments[1])) continue
            const effectBody = t.blockStatement([
                ...runnerBody.slice(0, -1).map((statement) => t.cloneNode(statement, true)),
                t.returnStatement(t.cloneNode(cleanupReturn.argument, true)),
            ])
            const replacement = t.expressionStatement(
                t.callExpression(
                    t.memberExpression(t.identifier('React'), t.identifier('useEffect')),
                    [
                        t.arrowFunctionExpression([], effectBody),
                        t.cloneNode(watchCall.arguments[1], true),
                    ],
                ),
            )
            replacements.set(Math.min(
                runnerIndex,
                cleanupIndex,
                readyIndex,
                mountIndex,
                watchIndex,
                unmountIndex,
            ), replacement)
            for (const index of [runnerIndex, cleanupIndex, readyIndex, mountIndex, watchIndex, unmountIndex]) {
                consumed.add(index)
            }
        }
    })

    return statements.flatMap((statement, index) => {
        if (replacements.has(index)) return [replacements.get(index)!]
        return consumed.has(index) ? [] : [statement]
    })
}

function createComponent(
    componentName: string,
    props: PropInfo[],
    emitInfo: EmitInfo | null,
    template: t.JSXElement,
    scriptStatements: t.Statement[],
): t.FunctionDeclaration {
    const names = [
        ...props.map((prop) => prop.name),
        ...(emitInfo?.events ?? []).map(eventNameToReactProp),
    ]

    const destructuredProperties = names.map((name) =>
        t.objectProperty(
            t.identifier(name),
            t.identifier(name),
            false,
            true,
        ),
    )

    const propsParameter = t.objectPattern(destructuredProperties)
    propsParameter.typeAnnotation = t.tsTypeAnnotation(
        t.tsTypeReference(
            t.identifier(`${componentName}Props`),
        ),
    )

    return t.functionDeclaration(
        t.identifier(componentName),
        [propsParameter],
        t.blockStatement([
            ...optimizeGeneratedEffectGroups(scriptStatements),
            t.returnStatement(template),
        ]),
    )
}

export function generateReactCode(
    componentName: string,
    props: PropInfo[],
    emitInfo: EmitInfo | null,
    templateSource: string,
    options: {
        states?: Map<string, ComposableState>
        moduleStatements?: t.Statement[]
        componentStatements?: t.Statement[]
        propsTypeName?: string | null
    } = {},
): string {
    const jsxElement = parseAndTransformTemplate(
        templateSource,
        emitInfo?.variableName ?? null,
        options.states,
    )

    const program = t.program([
        t.importDeclaration(
            [
                t.importDefaultSpecifier(
                    t.identifier('React'),
                ),
            ],
            t.stringLiteral('react'),
        ),

        ...(options.moduleStatements ?? []).filter((statement) => {
            const declaration = t.isExportNamedDeclaration(statement)
                ? statement.declaration
                : statement
            return !(
                (t.isTSInterfaceDeclaration(declaration) ||
                    t.isTSTypeAliasDeclaration(declaration)) &&
                [options.propsTypeName, `${componentName}Props`].includes(
                    declaration.id.name,
                )
            )
        }),

        t.exportNamedDeclaration(
            createPropsInterface(
                componentName,
                props,
                emitInfo,
            ),
        ),

        t.exportDefaultDeclaration(
            createComponent(
                componentName,
                props,
                emitInfo,
                jsxElement,
                options.componentStatements ?? [],
            ),
        ),
    ])

    const ast = t.file(program)

    return generate(ast, {
        comments: false,
        retainLines: false,
        concise: false,
        jsescOption: {
            minimal: true,
        },
    }).code
}
