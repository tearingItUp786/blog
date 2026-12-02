import { randomUUID } from 'node:crypto'
import {
	lstat,
	readFile,
	readdir,
	rename,
	rm,
	writeFile,
} from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createProcessor } from '@mdx-js/mdx'
import remarkFrontmatter from 'remark-frontmatter'
import remarkGfm from 'remark-gfm'
import { format } from 'vite-plus/fmt'

const processor = createProcessor({
	remarkPlugins: [remarkFrontmatter, remarkGfm],
})

type SyntaxNode = {
	type: string
	position?: { start: { offset?: number }; end: { offset?: number } }
	children?: SyntaxNode[]
}

function signature(source: string) {
	const tree = processor.parse(source)
	const protectedSource: string[] = []
	function visit(node: SyntaxNode) {
		if (node.type === 'yaml' || node.type === 'code') {
			const start = node.position?.start.offset
			const end = node.position?.end.offset
			if (start === undefined || end === undefined) {
				throw new Error('Cannot verify frontmatter or code fence positions')
			}
			protectedSource.push(source.slice(start, end))
		}
		node.children?.forEach(visit)
	}
	visit(tree)
	// Ignore only parser bookkeeping. Text, whitespace, nesting, JSX props,
	// expressions and import/export source must all remain identical.
	return JSON.stringify({
		tree: JSON.parse(
			JSON.stringify(tree, (key, value: unknown) =>
				key === 'position' || key === 'data' ? undefined : value,
			),
		) as unknown,
		protectedSource,
	})
}

export function assertEquivalentMdx(original: string, candidate: string) {
	if (signature(original) !== signature(candidate)) {
		throw new Error(
			'Unsafe MDX formatting: content, structure, frontmatter or code fences changed; original left unchanged',
		)
	}
}

export async function formatMdx(source: string, fileName = 'post.mdx') {
	// Parse before formatting; no imports, expressions or embed plugins execute.
	signature(source)
	const result = await format(fileName, source, {
		semi: false,
		singleQuote: true,
		useTabs: false,
		printWidth: 80,
		proseWrap: 'preserve',
		htmlWhitespaceSensitivity: 'strict',
		embeddedLanguageFormatting: 'off',
		endOfLine: source.includes('\r\n') ? 'crlf' : 'lf',
	})
	if (result.errors.length) {
		throw new Error(result.errors.map((error) => error.message).join('\n'))
	}
	assertEquivalentMdx(source, result.code)
	return result.code
}

const usage =
	'Usage: pnpm format:mdx [--check] <file.mdx|folder>... | --all\n--all selects content/**/*.mdx. All files are verified before any are written.'

async function collectFiles(inputs: string[]) {
	const files = new Set<string>()
	async function visit(input: string) {
		const file = path.resolve(input)
		const metadata = await lstat(file)
		if (metadata.isSymbolicLink()) {
			throw new Error(`Refusing symlink: ${file}`)
		}
		if (metadata.isDirectory()) {
			for (const name of (await readdir(file)).sort()) {
				if (['node_modules', '.git', '.swamp'].includes(name)) continue
				await visit(path.join(file, name))
			}
		} else if (metadata.isFile() && file.endsWith('.mdx')) {
			files.add(file)
		}
	}
	for (const input of inputs) await visit(input)
	if (!files.size) throw new Error('No MDX files found in the selected paths')
	return [...files].sort()
}

async function main(args: string[]) {
	let check = false
	let all = false
	let literalPaths = false
	const inputs: string[] = []
	for (const arg of args) {
		if (literalPaths) inputs.push(arg)
		else if (arg === '--') literalPaths = true
		else if (arg === '--check') check = true
		else if (arg === '--all') all = true
		else if (arg === '--help' || arg === '-h') {
			console.log(usage)
			return
		} else if (arg.startsWith('-'))
			throw new Error(`Unknown option: ${arg}\n${usage}`)
		else inputs.push(arg)
	}
	if ((all && inputs.length) || (!all && !inputs.length)) {
		throw new Error(usage)
	}
	const files = await collectFiles(all ? ['content'] : inputs)
	const pending = []
	// Preflight the whole selection. A parse/verification failure cannot leave
	// earlier files formatted while later ones are still unsafe.
	for (const file of files) {
		try {
			const metadata = await lstat(file)
			const source = await readFile(file, 'utf8')
			const candidate = await formatMdx(source, file)
			if (candidate !== source)
				pending.push({ file, source, candidate, metadata })
		} catch (error) {
			throw new Error(
				`${file}: ${error instanceof Error ? error.message : String(error)}`,
				{ cause: error },
			)
		}
	}
	if (check) {
		for (const { file } of pending) console.log(`Would format ${file}`)
		if (pending.length) process.exitCode = 1
	} else {
		for (const { file, source, candidate, metadata } of pending) {
			const temporary = path.join(
				path.dirname(file),
				`.${path.basename(file)}.${randomUUID()}.tmp`,
			)
			try {
				await writeFile(temporary, candidate, {
					flag: 'wx',
					mode: metadata.mode,
				})
				const current = await lstat(file)
				if (
					current.isSymbolicLink() ||
					current.ino !== metadata.ino ||
					(await readFile(file, 'utf8')) !== source
				)
					throw new Error(`${file}: changed during formatting; not overwritten`)
				await rename(temporary, file)
				console.log(`Formatted ${file}`)
			} finally {
				await rm(temporary, { force: true })
			}
		}
	}
	console.log(
		`Verified ${files.length} MDX file(s); ${pending.length} ${check ? 'need formatting' : 'formatted'}.`,
	)
}

if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
	main(process.argv.slice(2)).catch((error: unknown) => {
		console.error(error instanceof Error ? error.message : String(error))
		process.exitCode = 1
	})
}
