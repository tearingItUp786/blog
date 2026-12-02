import assert from 'node:assert/strict'
import {
	cp,
	mkdir,
	mkdtemp,
	readFile,
	readdir,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { model } from './blog.ts'

async function repository() {
	const root = fileURLToPath(new URL('../../', import.meta.url))
	const directory = await mkdtemp(path.join(tmpdir(), 'swamp-blog-'))
	await mkdir(path.join(directory, 'other'))
	await cp(
		path.join(root, 'other/create-blog.mjs'),
		path.join(directory, 'other/create-blog.mjs'),
	)
	await cp(
		path.join(root, 'plopfile.cjs'),
		path.join(directory, 'plopfile.cjs'),
	)
	await cp(
		path.join(root, 'plop-templates'),
		path.join(directory, 'plop-templates'),
		{ recursive: true },
	)
	await mkdir(path.join(directory, 'content/blog/20-existing'), {
		recursive: true,
	})
	await symlink(
		path.join(root, 'node_modules'),
		path.join(directory, 'node_modules'),
		'dir',
	)
	const resources: { spec: string; name: string; data: unknown }[] = []
	return {
		directory,
		resources,
		context: {
			repoDir: directory,
			signal: new AbortController().signal,
			logger: { info() {} },
			writeResource: (
				spec: string,
				name: string,
				data: Record<string, unknown>,
			) => {
				resources.push({ spec, name, data })
				return Promise.resolve({ name })
			},
		},
		[Symbol.asyncDispose]: () => rm(directory, { recursive: true }),
	}
}

const input = {
	title: 'Swamp creates a blog',
	date: '2020-02-29',
	tag: 'tooling',
	content:
		'import Note from "./note"\n\n<Note>My words ❤️ {{ untouched }}</Note>',
	description: 'A: description # with "quotes"',
	subtitle: 'My subtitle',
	hero: 'https://example.com/hero.png',
}

Deno.test('create runs Plop and records the path and unmodified MDX as a draft', async () => {
	await using temporary = await repository()
	const result = await model.methods.create.execute(input, temporary.context)
	const createdPath = 'content/blog/21-swamp-creates-a-blog/index.mdx'
	assert.deepEqual(temporary.resources, [
		{
			spec: 'post',
			name: 'created',
			data: { path: createdPath, ...input, draft: true },
		},
	])
	assert.deepEqual(result, { dataHandles: [{ name: 'created' }] })
	const original = await readFile(
		path.join(temporary.directory, createdPath),
		'utf8',
	)
	assert.equal(original.split('---\n\n')[1], `${input.content}\n`)
	await model.methods.create.execute(
		{ ...input, draft: false },
		temporary.context,
	)
	assert.equal(temporary.resources.length, 2)
	assert.deepEqual(temporary.resources[1].data, {
		path: 'content/blog/22-swamp-creates-a-blog/index.mdx',
		...input,
		draft: false,
	})
	assert.equal(
		await readFile(path.join(temporary.directory, createdPath), 'utf8'),
		original,
	)
})

Deno.test('invalid input and Plop failures never record a successful post', async () => {
	await using temporary = await repository()
	for (const values of [
		{ date: '../../escape' },
		{ date: '2026-02-30' },
		{ title: '!!!' },
		{ tag: '' },
		{ content: undefined },
		{ draft: 'false' },
		{ description: 123 },
	]) {
		await assert.rejects(
			model.methods.create.execute(
				{ ...input, ...values } as unknown as Parameters<
					typeof model.methods.create.execute
				>[0],
				temporary.context,
			),
		)
	}
	const blogDirectory = path.join(temporary.directory, 'content/blog')
	assert.deepEqual(await readdir(blogDirectory), ['20-existing'])
	const blocker = path.join(blogDirectory, '21-swamp-creates-a-blog')
	await writeFile(blocker, 'Do not overwrite')
	await assert.rejects(
		model.methods.create.execute(input, temporary.context),
		/Plop blog creation failed/,
	)
	assert.equal(await readFile(blocker, 'utf8'), 'Do not overwrite')
	assert.deepEqual(temporary.resources, [])
})
