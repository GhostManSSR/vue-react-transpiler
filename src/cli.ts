import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { parse } from '@babel/parser'
import { parse as parseSfc } from '@vue/compiler-sfc'
import {
    convertReactToVue,
    ReactToVueConversionError,
    convertVueToReact,
} from './index.js'

function printUsage(): void {
    console.log(`
Usage:
  vue-to-react-ast|react-to-vue-ast <input.vue|input.tsx> [output] [--name ComponentName]

Examples:
  vue-to-react-ast ./examples/Button.vue
  vue-to-react-ast ./Button.vue ./Button.tsx
  vue-to-react-ast ./Button.vue ./Button.tsx --name AppButton
  vue-to-react-ast ./Button.tsx
  vue-to-react-ast ./Button.tsx ./Button.vue
`.trim())
}

function getOptionValue(
    args: string[],
    optionName: string,
): string | undefined {
    const index = args.indexOf(optionName)

    if (index === -1) {
        return undefined
    }

    return args[index + 1]
}

async function loadCustomHookSources(
    inputPath: string,
    source: string,
): Promise<string[]> {
    const ast = parse(source, {
        sourceType: 'module',
        plugins: ['typescript', 'jsx'],
    })
    const sources: string[] = []
    const loadedPaths = new Set<string>()
    const extensions = ['.ts', '.tsx', '.js', '.jsx']

    for (const statement of ast.program.body) {
        if (!statement.type || statement.type !== 'ImportDeclaration') continue
        if (!statement.source.value.startsWith('.')) continue
        const importsCustomHook = statement.specifiers.some(
            (specifier) =>
                specifier.type === 'ImportSpecifier' &&
                specifier.imported.type === 'Identifier' &&
                /^use[A-Z]/.test(specifier.imported.name),
        )
        if (!importsCustomHook) continue

        const basePath = resolve(dirname(inputPath), statement.source.value)
        const candidates = [
            basePath,
            ...extensions.map((extension) => `${basePath}${extension}`),
            ...extensions.map((extension) => resolve(basePath, `index${extension}`)),
        ]
        const hookPath = candidates.find(existsSync)
        if (!hookPath || loadedPaths.has(hookPath)) continue
        loadedPaths.add(hookPath)
        sources.push(await readFile(hookPath, 'utf8'))
    }

    return sources
}

async function main(): Promise<void> {
    const args = process.argv.slice(2)

    if (
        args.length === 0 ||
        args.includes('--help') ||
        args.includes('-h')
    ) {
        printUsage()
        process.exit(args.length === 0 ? 1 : 0)
    }

    const input = args[0]

    if (!input) {
        printUsage()
        process.exit(1)
    }

    const positionalOutput = args.find(
        (arg, index) =>
            index > 0 &&
            !arg.startsWith('-') &&
            args[index - 1] !== '--name',
    )

    const isReactInput = /\.(?:tsx|jsx)$/i.test(input)
    const output =
        positionalOutput ??
        input.replace(
            isReactInput ? /\.(?:tsx|jsx)$/i : /\.vue$/i,
            isReactInput ? '.vue' : '.tsx',
        )

    const componentName = getOptionValue(args, '--name')

    const inputPath = resolve(input)
    const outputPath = resolve(output)
    const source = await readFile(inputPath, 'utf8')

    const result = isReactInput
        ? convertReactToVue(source, {
            componentName,
            customHookSources: await loadCustomHookSources(inputPath, source),
        })
        : convertVueToReact(source, {
            componentName,
            customComposableSources: await loadCustomHookSources(
                inputPath,
                parseSfc(source, { filename: inputPath }).descriptor.scriptSetup?.content ?? '',
            ),
        })

    await writeFile(outputPath, `${result.code}\n`, 'utf8')

    const diagnostics = result.diagnostics ?? []

    if (diagnostics.length > 0) {
        console.warn(
            diagnostics
                .map(
                    ({ componentName: diagnosticComponent, construct, message }) =>
                        `Warning: ${diagnosticComponent}: ${construct} - ${message}`,
                )
                .join('\n'),
        )
    }

    console.log(
        [
            `Converted: ${basename(inputPath)}`,
            `Output: ${outputPath}`,
            `Component: ${result.componentName}`,
            `Props: ${result.props.map((prop) => prop.name).join(', ') || 'none'}`,
            `Emits: ${result.emits.join(', ') || 'none'}`,
        ].join('\n'),
    )
}

main().catch((error: unknown) => {
    if (error instanceof ReactToVueConversionError) {
        console.error(
            [
                'Conversion stopped. The following constructs need manual migration:',
                ...error.diagnostics.map(
                    ({ componentName, construct, message }) =>
                        `  ${componentName}: ${construct} - ${message}`,
                ),
            ].join('\n'),
        )
        process.exit(1)
    }

    const message =
        error instanceof Error
            ? error.stack ?? error.message
            : String(error)

    console.error(message)
    process.exit(1)
})