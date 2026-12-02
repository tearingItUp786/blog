import { spawnSync } from 'node:child_process'
import {
	mkdir,
	mkdtemp,
	readFile,
	readdir,
	rm,
	writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import matter from 'gray-matter'
import nodePlop from 'node-plop'
import { describe, expect, it } from 'vite-plus/test'

const answers = {
	title: 'Supplied MDX stays mine',
	date: '2020-02-29',
	tag: 'tooling',
	content:
		'import Note from "./note"\n\n<Note label="R&D">\n  My **words** ❤️ {{ untouched }}\n</Note>\n\n```js\nconst value = "<hello>"\n```',
}

async function destination() {
	const directory = await mkdtemp(path.join(tmpdir(), 'create-blog-'))
	return {
		directory,
		[Symbol.asyncDispose]: () => rm(directory, { recursive: true }),
	}
}

function create(directory: string, input: unknown = answers) {
	return spawnSync(process.execPath, ['other/create-blog.mjs', directory], {
		input: JSON.stringify(input),
		encoding: 'utf8',
	})
}

describe('non-interactive blog generation', () => {
	it('uses the next blog number and preserves supplied MDX in a draft', async () => {
		await using temporary = await destination()
		await mkdir(path.join(temporary.directory, 'content/blog/02-old'), {
			recursive: true,
		})
		await mkdir(path.join(temporary.directory, 'content/blog/20-latest'))

		const result = create(temporary.directory)
		expect(result.stderr).toBe('')
		expect(result.status).toBe(0)
		const relativePath = 'content/blog/21-supplied-mdx-stays-mine/index.mdx'
		expect(JSON.parse(result.stdout)).toEqual({
			path: relativePath,
			...answers,
			draft: true,
		})
		const file = await readFile(
			path.join(temporary.directory, relativePath),
			'utf8',
		)
		expect(matter(file).data).toEqual({
			title: answers.title,
			date: new Date('2020-02-29'),
			tag: 'tooling',
			draft: true,
		})
		expect(file.split('---\n\n')[1]).toBe(`${answers.content}\n`)
	})

	it.each([
		{
			title: 'Node: streams # "quotes"\nand newlines',
			tag: 'null',
			description: 'A: description # with "quotes"\nand another line',
			subtitle: 'false',
			hero: 'https://example.com/image.png?x=1&y=2',
		},
		{
			title: 'true',
			tag: 'false',
			description: '',
			subtitle: '',
			hero: '',
		},
	])(
		'round-trips optional frontmatter and supports draft false: %j',
		async (values) => {
			await using temporary = await destination()
			const result = create(temporary.directory, {
				...answers,
				...values,
				draft: false,
			})
			expect(result.stderr).toBe('')
			expect(result.status).toBe(0)
			const created = JSON.parse(result.stdout) as { path: string }
			const file = await readFile(
				path.join(temporary.directory, created.path),
				'utf8',
			)
			expect(matter(file).data).toMatchObject({ ...values, draft: false })
		},
	)

	it('starts at 01 and creates another numbered post without changing the first', async () => {
		await using temporary = await destination()
		const first = create(temporary.directory)
		expect(first.status).toBe(0)
		expect(JSON.parse(first.stdout).path).toBe(
			'content/blog/01-supplied-mdx-stays-mine/index.mdx',
		)
		const firstPath = path.join(
			temporary.directory,
			'content/blog/01-supplied-mdx-stays-mine/index.mdx',
		)
		const original = await readFile(firstPath, 'utf8')
		const second = create(temporary.directory, {
			...answers,
			content: 'A different body',
		})
		expect(second.status).toBe(0)
		expect(JSON.parse(second.stdout).path).toBe(
			'content/blog/02-supplied-mdx-stays-mine/index.mdx',
		)
		expect(await readFile(firstPath, 'utf8')).toBe(original)
	})

	it('ignores unnumbered directories and files when selecting the next number', async () => {
		await using temporary = await destination()
		const blogDirectory = path.join(temporary.directory, 'content/blog')
		await mkdir(path.join(blogDirectory, '99-old'), { recursive: true })
		await mkdir(path.join(blogDirectory, 'assets'))
		await writeFile(path.join(blogDirectory, '999-not-a-directory'), 'keep')
		const result = create(temporary.directory)
		expect(result.status).toBe(0)
		expect(JSON.parse(result.stdout).path).toBe(
			'content/blog/100-supplied-mdx-stays-mine/index.mdx',
		)
	})

	it('does not overwrite an existing file blocking the next directory', async () => {
		await using temporary = await destination()
		const blogDirectory = path.join(temporary.directory, 'content/blog')
		await mkdir(blogDirectory, { recursive: true })
		const blocker = path.join(blogDirectory, '01-supplied-mdx-stays-mine')
		await writeFile(blocker, 'Keep this file')
		const result = create(temporary.directory)
		expect(result.status).toBe(1)
		expect(await readFile(blocker, 'utf8')).toBe('Keep this file')
	})

	it('never gives concurrent creations the same output file', async () => {
		await using temporary = await destination()
		const plop = await nodePlop(path.resolve('plopfile.cjs'), {
			destBasePath: temporary.directory,
			force: false,
		})
		const results = await Promise.allSettled(
			['First body', 'Second body'].map((content) =>
				plop.getGenerator('blog').runActions({ ...answers, content }),
			),
		)
		const successfulPaths: string[] = []
		for (const [index, result] of results.entries()) {
			if (result.status !== 'fulfilled' || result.value.failures.length)
				continue
			const created = result.value.changes[0]
			expect(created).toBeDefined()
			const createdPath = created!.path.replace(/^[/\\]+/, '')
			successfulPaths.push(createdPath)
			const file = await readFile(
				path.join(temporary.directory, createdPath),
				'utf8',
			)
			expect(matter(file).data.draft).toBe(true)
			expect(file.split('---\n\n')[1]).toBe(
				index === 0 ? 'First body\n' : 'Second body\n',
			)
		}
		expect(successfulPaths.length).toBeGreaterThan(0)
		expect(new Set(successfulPaths).size).toBe(successfulPaths.length)
	})

	it('keeps traversal-like titles inside the blog directory', async () => {
		await using temporary = await destination()
		const result = create(temporary.directory, {
			...answers,
			title: '../../Escaping / paths',
		})
		expect(result.status).toBe(0)
		expect(JSON.parse(result.stdout).path).toBe(
			'content/blog/01-escaping-paths/index.mdx',
		)
	})

	it.each([
		{ title: '' },
		{ title: '!!!' },
		{ date: '../../escape' },
		{ date: '2026-02-30' },
		{ tag: ' ' },
		{ content: undefined },
		{ draft: 'false' },
		{ description: 123 },
		{ subtitle: false },
		{ hero: [] },
	])('rejects invalid input without creating files: %j', async (values) => {
		await using temporary = await destination()
		const result = create(temporary.directory, { ...answers, ...values })
		expect(result.status).toBe(1)
		expect(result.stderr).toContain('Invalid blog input')
		expect(await readdir(temporary.directory)).toEqual([])
	})
})
