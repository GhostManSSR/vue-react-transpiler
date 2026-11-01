import { parseExpression as parseBabelExpression } from '@babel/parser'
import * as t from '@babel/types'
import {
    ElementTypes,
    NodeTypes,
    baseParse,
    type ElementNode,
    type RootNode,
    type SimpleExpressionNode,
    type TemplateChildNode,
} from '@vue/compiler-dom'
import type { ComposableState } from './composables/types.js'
import { transformVueExpression } from './expressions.js'

type JSXChildNode =
    | t.JSXText
    | t.JSXExpressionContainer
    | t.JSXSpreadChild
    | t.JSXElement
    | t.JSXFragment

type TemplateElement = Extract<TemplateChildNode, { type: NodeTypes.ELEMENT }>

function getConditionalDirective(
    node: TemplateChildNode,
): { name: 'if' | 'else-if' | 'else'; expression: string | null } | null {
    if (node.type !== NodeTypes.ELEMENT) return null
    const directive = node.props.find(
        (prop) =>
            prop.type === NodeTypes.DIRECTIVE &&
            ['if', 'else-if', 'else'].includes(prop.name),
    )
    if (!directive || directive.type !== NodeTypes.DIRECTIVE) return null
    return {
        name: directive.name as 'if' | 'else-if' | 'else',
        expression: directive.exp?.type === NodeTypes.SIMPLE_EXPRESSION
            ? directive.exp.content
            : null,
    }
}

function withoutConditionalDirective(node: TemplateElement): TemplateElement {
    return {
        ...node,
        props: node.props.filter(
            (prop) =>
                prop.type !== NodeTypes.DIRECTIVE ||
                !['if', 'else-if', 'else'].includes(prop.name),
        ),
    } as TemplateElement
}

function transformConditionalBranch(
    node: TemplateElement,
    emitVariableName: string | null,
    states: Map<string, ComposableState>,
): JSXChildNode[] {
    const element = withoutConditionalDirective(node)
    if (element.tagType === ElementTypes.TEMPLATE) {
        return transformTemplateChildren(
            element.children,
            emitVariableName,
            states,
        )
    }
    return [transformElement(element, emitVariableName, states)]
}

function toConditionalExpression(children: JSXChildNode[]): t.Expression {
    if (
        children.length === 1 &&
        (t.isJSXElement(children[0]) || t.isJSXFragment(children[0]))
    ) {
        return children[0]
    }
    if (
        children.length === 1 &&
        t.isJSXExpressionContainer(children[0]) &&
        t.isExpression(children[0].expression)
    ) {
        return children[0].expression
    }
    return t.jsxFragment(
        t.jsxOpeningFragment(),
        t.jsxClosingFragment(),
        children,
    )
}

function transformTemplateChildren(
    children: TemplateChildNode[],
    emitVariableName: string | null,
    states: Map<string, ComposableState>,
): JSXChildNode[] {
    const result: JSXChildNode[] = []
    for (let index = 0; index < children.length; index += 1) {
        const child = children[index]
        if (!child) continue
        const conditional = getConditionalDirective(child)
        if (!conditional || conditional.name !== 'if' || child.type !== NodeTypes.ELEMENT) {
            if (conditional && conditional.name !== 'if') {
                throw new Error(
                    `Vue v-${conditional.name} directive must follow a v-if or v-else-if branch`,
                )
            }
            const transformed = transformTemplateChild(child, emitVariableName, states)
            if (transformed) result.push(transformed)
            continue
        }
        if (!conditional.expression) {
            throw new Error('Vue v-if directive requires an expression')
        }

        const branches: Array<{ test: string | null; node: TemplateElement }> = [
            { test: conditional.expression, node: child },
        ]
        let nextIndex = index + 1
        while (nextIndex < children.length) {
            const next = children[nextIndex]
            const nextConditional = next ? getConditionalDirective(next) : null
            if (
                !next ||
                next.type !== NodeTypes.ELEMENT ||
                !nextConditional ||
                nextConditional.name === 'if'
            ) {
                break
            }
            if (
                nextConditional.name === 'else-if' &&
                !nextConditional.expression
            ) {
                throw new Error('Vue v-else-if directive requires an expression')
            }
            branches.push({
                test: nextConditional.name === 'else' ? null : nextConditional.expression,
                node: next,
            })
            nextIndex += 1
            if (nextConditional.name === 'else') break
        }
        index = nextIndex - 1

        let alternate: t.Expression = t.nullLiteral()
        for (const branch of [...branches].reverse()) {
            const rendered = transformConditionalBranch(
                branch.node,
                emitVariableName,
                states,
            )
            const consequent = toConditionalExpression(rendered)
            alternate = branch.test
                ? t.conditionalExpression(
                    transformVueExpression(
                        parseExpression(branch.test),
                        states,
                        'VueTemplate',
                    ),
                    consequent,
                    alternate,
                )
                : consequent
        }
        result.push(t.jsxExpressionContainer(alternate))
    }
    return result
}

export function eventNameToReactProp(
    eventName: string,
): string {
    const normalized = eventName
        .split(/[-:]/g)
        .filter(Boolean)
        .map(
            (part) =>
                part.charAt(0).toUpperCase() +
                part.slice(1),
        )
        .join('')

    return `on${normalized}`
}

function parseExpression(
    expression: string,
): t.Expression {
    return parseBabelExpression(expression, {
        sourceType: 'module',
        plugins: ['typescript', 'jsx'],
    }) as t.Expression
}

function getExpressionContent(
    expression: SimpleExpressionNode | undefined,
): string | null {
    return expression?.content ?? null
}

function toReactAttributeName(name: string): string {
    const names: Record<string, string> = {
        class: 'className',
        for: 'htmlFor',
        readonly: 'readOnly',
        tabindex: 'tabIndex',
        maxlength: 'maxLength',
        colspan: 'colSpan',
        rowspan: 'rowSpan',
        autofocus: 'autoFocus',
        autocomplete: 'autoComplete',
        contenteditable: 'contentEditable',
        spellcheck: 'spellCheck',
    }

    return names[name.toLowerCase()] ?? name
}

function isEmitCall(
    expression: t.Expression,
    emitVariableName: string | null,
): expression is t.CallExpression {
    if (!emitVariableName) {
        return false
    }

    return (
        t.isCallExpression(expression) &&
        t.isIdentifier(expression.callee) &&
        expression.callee.name === emitVariableName &&
        expression.arguments.length > 0 &&
        t.isStringLiteral(expression.arguments[0])
    )
}

function createEmitHandler(
    eventName: string,
): t.ArrowFunctionExpression {
    const callbackPropName = eventNameToReactProp(eventName)

    return t.arrowFunctionExpression(
        [],
        t.optionalCallExpression(
            t.identifier(callbackPropName),
            [],
            true,
        ),
    )
}

function transformElement(
    node: ElementNode,
    emitVariableName: string | null,
    states: Map<string, ComposableState>,
): t.JSXElement {
    const attributes: Array<
        t.JSXAttribute | t.JSXSpreadAttribute
    > = []

    for (const prop of node.props) {
        if (prop.type === NodeTypes.ATTRIBUTE) {
            attributes.push(
                t.jsxAttribute(
                    t.jsxIdentifier(toReactAttributeName(prop.name)),
                    prop.value
                        ? t.stringLiteral(prop.value.content)
                        : null,
                ),
            )

            continue
        }

        if (
            prop.type === NodeTypes.DIRECTIVE &&
            prop.name === 'bind' &&
            prop.arg?.type === NodeTypes.SIMPLE_EXPRESSION
        ) {
            const expressionContent = getExpressionContent(
                prop.exp?.type === NodeTypes.SIMPLE_EXPRESSION
                    ? prop.exp
                    : undefined,
            )

            const value = expressionContent
                ? transformVueExpression(
                    parseExpression(expressionContent),
                    states,
                    'VueTemplate',
                )
                : t.booleanLiteral(true)

            attributes.push(
                t.jsxAttribute(
                    t.jsxIdentifier(toReactAttributeName(prop.arg.content)),
                    t.jsxExpressionContainer(value),
                ),
            )

            continue
        }

        if (
            prop.type === NodeTypes.DIRECTIVE &&
            prop.name === 'on' &&
            prop.arg?.type === NodeTypes.SIMPLE_EXPRESSION
        ) {
            const expressionContent = getExpressionContent(
                prop.exp?.type === NodeTypes.SIMPLE_EXPRESSION
                    ? prop.exp
                    : undefined,
            )

            if (!expressionContent) {
                throw new Error(
                    `Event "@${prop.arg.content}" has no expression`,
                )
            }

            const vueEventName = prop.arg.content
            const reactEventName =
                eventNameToReactProp(vueEventName)

            const expression = transformVueExpression(
                parseExpression(expressionContent),
                states,
                'VueTemplate',
            )

            const value = isEmitCall(expression, emitVariableName)
                ? createEmitHandler(
                    (expression.arguments[0] as t.StringLiteral).value,
                )
                : t.isArrowFunctionExpression(expression) ||
                    t.isFunctionExpression(expression) ||
                    t.isIdentifier(expression) ||
                    t.isMemberExpression(expression)
                    ? expression
                    : t.arrowFunctionExpression([], expression)

            attributes.push(
                t.jsxAttribute(
                    t.jsxIdentifier(reactEventName),
                    t.jsxExpressionContainer(value),
                ),
            )

            continue
        }

        const directiveName =
            prop.type === NodeTypes.DIRECTIVE
                ? prop.name
                : 'unknown'

        throw new Error(
            `Unsupported Vue directive: ${directiveName}`,
        )
    }

    const children = transformTemplateChildren(
        node.children,
        emitVariableName,
        states,
    )

    const selfClosing = children.length === 0

    return t.jsxElement(
        t.jsxOpeningElement(
            t.jsxIdentifier(node.tag),
            attributes,
            selfClosing,
        ),
        selfClosing
            ? null
            : t.jsxClosingElement(
                t.jsxIdentifier(node.tag),
            ),
        children,
        selfClosing,
    )
}

function transformTemplateChild(
    node: TemplateChildNode,
    emitVariableName: string | null,
    states: Map<string, ComposableState>,
): JSXChildNode | null {
    if (node.type === NodeTypes.TEXT) {
        const text = node.content.replace(/\s+/g, ' ')

        return text.trim()
            ? t.jsxText(text)
            : null
    }

    if (node.type === NodeTypes.INTERPOLATION) {
        if (
            node.content.type !==
            NodeTypes.SIMPLE_EXPRESSION
        ) {
            throw new Error(
                'Only simple interpolation expressions are supported',
            )
        }

        return t.jsxExpressionContainer(
            transformVueExpression(
                parseExpression(node.content.content),
                states,
                'VueTemplate',
            ),
        )
    }

    if (node.type === NodeTypes.ELEMENT) {
        const conditional = getConditionalDirective(node)
        if (conditional) {
            return null
        }
        if (node.tagType === ElementTypes.TEMPLATE) {
            const children = transformTemplateChildren(
                node.children,
                emitVariableName,
                states,
            )
            return t.jsxFragment(
                t.jsxOpeningFragment(),
                t.jsxClosingFragment(),
                children,
            )
        }
        return transformElement(node, emitVariableName, states)
    }

    throw new Error(
        `Unsupported template node type: ${node.type}`,
    )
}

export function parseAndTransformTemplate(
    templateSource: string,
    emitVariableName: string | null,
    states: Map<string, ComposableState> = new Map(),
): t.JSXElement {
    const templateAst: RootNode = baseParse(templateSource)

    const children = transformTemplateChildren(
        templateAst.children,
        emitVariableName,
        states,
    )

    if (
        children.length !== 1 ||
        !t.isJSXElement(children[0])
    ) {
        throw new Error(
            'Only one root HTML element is supported in this version',
        )
    }

    return children[0]
}