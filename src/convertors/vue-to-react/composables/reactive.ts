import * as t from '@babel/types'

export function convertReactive(
    name: string,
    setter: string,
    initializer: t.Expression,
    typeParameters?: t.TSTypeParameterInstantiation,
): t.VariableDeclaration {
    if (!t.isObjectExpression(initializer)) {
        throw new Error('reactive - only object literal initializers are supported')
    }
    const useState = t.callExpression(
        t.memberExpression(t.identifier('React'), t.identifier('useState')),
        [initializer],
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
