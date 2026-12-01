import * as t from '@babel/types'

export function convertRef(
    name: string,
    setter: string,
    initializer: t.Expression,
    typeParameters?: t.TSTypeParameterInstantiation,
): t.VariableDeclaration {
    const useState = t.callExpression(
        t.memberExpression(t.identifier('React'), t.identifier('useState')),
        [
            t.isArrowFunctionExpression(initializer) ||
                t.isFunctionExpression(initializer)
                ? t.arrowFunctionExpression([], initializer)
                : initializer,
        ],
    )
    if (typeParameters) {
        useState.typeParameters = typeParameters
    }

    return t.variableDeclaration('const', [
        t.variableDeclarator(
            t.arrayPattern([t.identifier(name), t.identifier(setter)]),
            useState,
        ),
    ])
}
