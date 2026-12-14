import * as t from '@babel/types'
import { printNode } from './expressions.js'
import { transformExpression } from './expressions.js'
import type { StateBinding } from './hooks/use-state.js'

export function getTagName(
    name: t.JSXIdentifier | t.JSXMemberExpression | t.JSXNamespacedName,
): string {
    if (t.isJSXNamespacedName(name)) {
        throw new Error('Namespaced JSX elements are not supported')
    }
    return printNode(name)
}

export function escapeAttribute(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
}

export function escapeText(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/\{\{/g, '&#123;&#123;')
}

export function normalizeText(value: string): string {
    const lines = value.replace(/\r\n?/g, '\n').split('\n')
    const parts: string[] = []
    for (let index = 0; index < lines.length; index += 1) {
        let line = lines[index]?.replace(/\t/g, ' ') ?? ''
        if (index > 0) line = line.trimStart()
        if (index < lines.length - 1) line = line.trimEnd()
        if (line) parts.push(line)
    }
    return parts.join(' ')
}

export function eventName(name: string): string | null {
    if (!/^on[A-Z]/.test(name)) return null
    const nativeName = name.slice(2)
    if (nativeName === 'DoubleClick') return 'dblclick'
    return nativeName.toLowerCase()
}

function getConditionalElement(
    expression: t.Expression,
): { test: t.Expression; element: t.JSXElement; inverted: boolean } | null {
    if (!t.isConditionalExpression(expression)) return null
    if (
        t.isJSXElement(expression.consequent) &&
        t.isNullLiteral(expression.alternate)
    ) {
        return {
            test: expression.test,
            element: expression.consequent,
            inverted: false,
        }
    }
    if (
        t.isNullLiteral(expression.consequent) &&
        t.isJSXElement(expression.alternate)
    ) {
        return {
            test: expression.test,
            element: expression.alternate,
            inverted: true,
        }
    }
    return null
}

function toVueAttributeName(name: string): string {
    const names: Record<string, string> = {
        readOnly: 'readonly',
        tabIndex: 'tabindex',
        maxLength: 'maxlength',
        colSpan: 'colspan',
        rowSpan: 'rowspan',
        autoFocus: 'autofocus',
        autoComplete: 'autocomplete',
        contentEditable: 'contenteditable',
        spellCheck: 'spellcheck',
    }

    return names[name] ?? name
}

function transformAttribute(
    attribute: t.JSXAttribute | t.JSXSpreadAttribute,
    states: Map<string, StateBinding>,
    componentName: string,
): string {
    if (t.isJSXSpreadAttribute(attribute)) {
        const expression = transformExpression(
            attribute.argument,
            states,
            'template',
            componentName,
        )
        return `v-bind="${escapeAttribute(printNode(expression))}"`
    }
    if (!t.isJSXIdentifier(attribute.name)) {
        throw new Error('Namespaced JSX attributes are not supported')
    }
    const originalName = attribute.name.name
    if (
        originalName === 'ref' &&
        t.isJSXExpressionContainer(attribute.value) &&
        t.isIdentifier(attribute.value.expression) &&
        states.get(attribute.value.expression.name)?.setter === ''
    ) {
        return `ref="${escapeAttribute(attribute.value.expression.name)}"`
    }
    const listener = eventName(originalName)
    const name = listener
        ? `@${listener}`
        : originalName === 'className'
            ? 'class'
            : originalName === 'htmlFor'
                ? 'for'
                : toVueAttributeName(originalName)
    if (attribute.value === null) return name
    if (t.isStringLiteral(attribute.value)) {
        return `${name}="${escapeAttribute(attribute.value.value)}"`
    }
    if (!t.isJSXExpressionContainer(attribute.value)) {
        throw new Error(`Unsupported JSX attribute value for "${originalName}"`)
    }
    const expression = attribute.value.expression
    if (t.isJSXEmptyExpression(expression)) return ''
    const binding = listener ? name : `:${name}`
    const transformed = transformExpression(
        expression,
        states,
        'template',
        componentName,
    )
    return `${binding}="${escapeAttribute(printNode(transformed))}"`
}

function transformChild(
    child: t.JSXElement['children'][number],
    states: Map<string, StateBinding>,
    componentName: string,
    depth: number,
): string {
    if (t.isJSXText(child)) {
        return escapeText(normalizeText(child.value))
    }

    if (t.isJSXExpressionContainer(child)) {
        if (t.isJSXEmptyExpression(child.expression)) return ''

        const expression = child.expression

        if (
            t.isLogicalExpression(expression) &&
            expression.operator === '&&' &&
            t.isJSXElement(expression.right)
        ) {
            const condition = printNode(
                transformExpression(
                    expression.left,
                    states,
                    'template',
                    componentName,
                ),
            )

            const element = transformElement(
                expression.right,
                states,
                componentName,
                depth + 1,
            )

            return `<template v-if="${escapeAttribute(condition)}">\n${'  '.repeat(depth + 1)}${element}\n${'  '.repeat(depth)}</template>`
        }

        if (
            t.isConditionalExpression(expression) &&
            t.isJSXElement(expression.consequent) &&
            t.isJSXElement(expression.alternate)
        ) {
            const condition = printNode(
                transformExpression(
                    expression.test,
                    states,
                    'template',
                    componentName,
                ),
            )
            const consequent = transformElement(
                expression.consequent,
                states,
                componentName,
                depth + 1,
            )
            const alternate = transformElement(
                expression.alternate,
                states,
                componentName,
                depth + 1,
            )
            const indent = '  '.repeat(depth)
            const childIndent = '  '.repeat(depth + 1)
            return `<template v-if="${escapeAttribute(condition)}">\n${childIndent}${consequent}\n${indent}</template>\n${indent}<template v-else>\n${childIndent}${alternate}\n${indent}</template>`
        }

        const conditionalElement = getConditionalElement(expression)
        if (conditionalElement) {
            const condition = printNode(
                transformExpression(
                    conditionalElement.test,
                    states,
                    'template',
                    componentName,
                ),
            )
            const element = transformElement(
                conditionalElement.element,
                states,
                componentName,
                depth + 1,
            )
            const guard = conditionalElement.inverted ? `!(${condition})` : condition
            return `<template v-if="${escapeAttribute(guard)}">\n${'  '.repeat(depth + 1)}${element}\n${'  '.repeat(depth)}</template>`
        }

        if (t.isJSXElement(expression)) {
            return transformElement(expression, states, componentName, depth)
        }

        const transformed = transformExpression(
            expression,
            states,
            'template',
            componentName,
        )

        return `{{ ${printNode(transformed)} }}`
    }

    if (t.isJSXElement(child)) {
        return transformElement(child, states, componentName, depth)
    }

    throw new Error('JSX fragments and spread children are not supported')
}

export function transformElement(
    element: t.JSXElement,
    states: Map<string, StateBinding>,
    componentName: string,
    depth = 0,
): string {
    const tag = getTagName(element.openingElement.name)
    const attributes = element.openingElement.attributes
        .map((attribute) => transformAttribute(attribute, states, componentName))
        .filter(Boolean)
    const opening = `<${tag}${attributes.length ? ` ${attributes.join(' ')}` : ''}`
    const children = element.children
        .map((child) => transformChild(child, states, componentName, depth + 1))
        .filter(Boolean)
    const hasElementChildren = element.children.some(
        (child) =>
            t.isJSXElement(child) ||
            (t.isJSXExpressionContainer(child) &&
                (t.isJSXElement(child.expression) ||
                    (t.isLogicalExpression(child.expression) &&
                        t.isJSXElement(child.expression.right)) ||
                    (t.isConditionalExpression(child.expression) &&
                        (getConditionalElement(child.expression) !== null ||
                            (t.isJSXElement(child.expression.consequent) &&
                                t.isJSXElement(child.expression.alternate)))))),
    )
    const formattedChildren = hasElementChildren
        ? `\n${children
            .map((child) => `${'  '.repeat(depth + 1)}${child}`)
            .join('\n')}\n${'  '.repeat(depth)}`
        : children.join('')
    if (element.openingElement.selfClosing && children.length === 0) return `${opening} />`
    return `${opening}>${formattedChildren}</${tag}>`
}
