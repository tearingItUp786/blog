import { spawnSync } from 'node:child_process'
import {
	mkdtemp,
	mkdir,
	readFile,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'

describe('safe MDX formatting', () => {
	it('formats Markdown without rewrapping prose or changing frontmatter and examples', async () => {
		const { formatMdx } = await import('../../other/format-mdx.ts')
		const source = `---
title: 'Keep: this # exactly'
draft: true
---

##    A heading

This intentionally long sentence should stay on exactly one line because wrapping prose is not part of this command.

\`\`\`javascript:title=example.js {1}
const   example={a:1}; // Keep this example exactly.
\`\`\`

\`\`\`mermaid
graph LR
    A --> B
\`\`\`
`
		expect(await formatMdx(source, 'post.mdx')).toBe(
			source.replace('##    A heading', '## A heading'),
		)
	})

	it.each([
		[
			'inline JSX spacing',
			'<span>Hello </span>world\n',
			'<span>Hello</span>world\n',
		],
		['Markdown nesting', '> A quote\n', 'A quote\n'],
		['expressions', 'Answer: {value + 1}\n', 'Answer: {value + 2}\n'],
		['JSX props', '<Card title="Original" />\n', '<Card title="Changed" />\n'],
		[
			'imports',
			'import X from "./a"\n\n<X />\n',
			'import X from "./b"\n\n<X />\n',
		],
		['frontmatter bytes', '---\ntitle: "A"\n---\n', "---\ntitle: 'A'\n---\n"],
		['code fence bytes', '```js\nlet x=1\n```\n', '```js\nlet x = 1\n```\n'],
		['fence metadata', '```js {1}\nx\n```\n', '```js {2}\nx\n```\n'],
		[
			'Mermaid fences',
			'```mermaid\nA-->B\n```\n',
			'```mermaid\nA --> B\n```\n',
		],
		[
			'GFM tables',
			'| A | B |\n| - | - |\n| x | y |\n',
			'| A | B |\n| - | - |\n| x | z |\n',
		],
	])(
		'rejects a candidate that changes %s even when both parse',
		async (_name, before, after) => {
			const { assertEquivalentMdx } = await import('../../other/format-mdx.ts')
			expect(() => assertEquivalentMdx(before, after)).toThrow(
				/unsafe|changed/i,
			)
		},
	)

	it('accepts equivalent Markdown marker changes but not malformed MDX', async () => {
		const { assertEquivalentMdx, formatMdx } =
			await import('../../other/format-mdx.ts')
		expect(() =>
			assertEquivalentMdx('##   Heading\n\n* hi\n', '## Heading\n\n- hi\n'),
		).not.toThrow()
		await expect(formatMdx('<Card>Unclosed\n')).rejects.toThrow()
	})

	it('keeps nested Markdown, JSX whitespace, expressions and comments intact', async () => {
		const { formatMdx } = await import('../../other/format-mdx.ts')
		const source = `import Card from './not-installed.js'

##    Components

<Card>

> Quoted **Markdown**
>
> - An item with \`inline code\`

</Card>

<span>Hello </span>world {value}

{false && <span>Hidden</span>}

{/* Keep this comment */}
`
		expect(await formatMdx(source)).toBe(
			source.replace('##    Components', '## Components'),
		)
	})

	it('refuses formatter rewrites of a code fence instead of silently changing it', async () => {
		const { formatMdx } = await import('../../other/format-mdx.ts')
		await expect(formatMdx('~~~js\nlet x=1\n~~~\n')).rejects.toThrow(/unsafe/i)
	})
})

const script = path.resolve('other/format-mdx.ts')
async function temporaryDirectory() {
	const directory = await mkdtemp(path.join(os.tmpdir(), 'safe-mdx-'))
	return {
		directory,
		async [Symbol.asyncDispose]() {
			await rm(directory, { recursive: true, force: true })
		},
	}
}

function run(directory: string, ...args: string[]) {
	return spawnSync(
		process.execPath,
		['--import', import.meta.resolve('tsx'), script, ...args],
		{
			cwd: directory,
			encoding: 'utf8',
		},
	)
}

describe('MDX formatting terminal command', { timeout: 30000 }, () => {
	it('formats an explicit spaced file path and makes --check read-only', async () => {
		await using temporary = await temporaryDirectory()
		const file = path.join(temporary.directory, 'a spaced post.mdx')
		await writeFile(file, '##    Hello\n')
		const check = run(temporary.directory, '--check', file)
		expect(check.status).toBe(1)
		expect(await readFile(file, 'utf8')).toBe('##    Hello\n')
		const formatted = run(temporary.directory, file)
		expect(formatted.status).toBe(0)
		expect(await readFile(file, 'utf8')).toBe('## Hello\n')
		expect(run(temporary.directory, '--check', file).status).toBe(0)
	})

	it('requires an explicit scope and reserves --all for content MDX only', async () => {
		await using temporary = await temporaryDirectory()
		await mkdir(path.join(temporary.directory, 'content'))
		await writeFile(
			path.join(temporary.directory, 'content/post.mdx'),
			'##    Hello\n',
		)
		await writeFile(
			path.join(temporary.directory, 'other.mdx'),
			'##    Outside\n',
		)
		await writeFile(
			path.join(temporary.directory, 'content/notes.md'),
			'##    Markdown\n',
		)
		const missing = run(temporary.directory)
		expect(missing.status).toBe(1)
		expect(missing.stderr).toMatch(/usage|path|scope/i)
		expect(
			await readFile(
				path.join(temporary.directory, 'content/post.mdx'),
				'utf8',
			),
		).toBe('##    Hello\n')
		expect(run(temporary.directory, '--all').status).toBe(0)
		expect(
			await readFile(
				path.join(temporary.directory, 'content/post.mdx'),
				'utf8',
			),
		).toBe('## Hello\n')
		expect(
			await readFile(path.join(temporary.directory, 'other.mdx'), 'utf8'),
		).toBe('##    Outside\n')
		expect(
			await readFile(
				path.join(temporary.directory, 'content/notes.md'),
				'utf8',
			),
		).toBe('##    Markdown\n')
	})

	it.each(['<Card>Unclosed\n', '~~~js\nlet x=1\n~~~\n'])(
		'preflights every selected file before writing any when one is unsafe: %s',
		async (unsafe) => {
			await using temporary = await temporaryDirectory()
			const first = path.join(temporary.directory, 'a.mdx')
			const second = path.join(temporary.directory, 'b.mdx')
			await writeFile(first, '##    Hello\n')
			await writeFile(second, unsafe)
			const result = run(temporary.directory, temporary.directory)
			expect(result.status).toBe(1)
			expect(result.stderr).toContain('b.mdx')
			expect(await readFile(first, 'utf8')).toBe('##    Hello\n')
			expect(await readFile(second, 'utf8')).toBe(unsafe)
		},
	)

	it('refuses a symlink rather than rewriting a file outside the selected scope', async () => {
		await using temporary = await temporaryDirectory()
		const target = path.join(temporary.directory, 'target.mdx')
		const link = path.join(temporary.directory, 'link.mdx')
		await writeFile(target, '##    Hello\n')
		await symlink(target, link)
		const result = run(temporary.directory, link)
		expect(result.status).toBe(1)
		expect(result.stderr).toMatch(/symlink/i)
		expect(await readFile(target, 'utf8')).toBe('##    Hello\n')
	})
})
