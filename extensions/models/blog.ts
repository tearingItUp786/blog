/** Generate numbered blog posts with the repository's Plop generator. @module */
import { spawn } from 'node:child_process'
import path from 'node:path'

import { z } from 'npm:zod@4.3.6'

const CreateArgs = z.object({
	title: z.string().trim().min(1),
	date: z.iso.date(),
	tag: z.string().trim().min(1),
	content: z
		.string()
		.describe(
			"The supplied MDX body. Preserve the author's wording, imports, JSX, code fences, and formatting; do not rewrite it or append a source link.",
		),
	draft: z.boolean().default(true),
	description: z.string().optional(),
	subtitle: z.string().optional(),
	hero: z.string().optional(),
})
const CreatedPost = CreateArgs.extend({ path: z.string().min(1) })

/** Local Plop integration; requires Node and installed repository dependencies. */
export const model = {
	type: '@tearingitup786/blog',
	version: '2026.11.14.1',
	globalArguments: z.object({}),
	resources: {
		post: {
			description: 'Created blog path and supplied post content',
			schema: CreatedPost,
			lifetime: 'infinite',
			garbageCollection: 10,
		},
	},
	methods: {
		create: {
			description:
				'Create the next numbered blog post using Plop without prompts, preserving supplied MDX and defaulting to a draft; never overwrite a post',
			arguments: CreateArgs,
			execute: async (
				args: z.input<typeof CreateArgs>,
				context: {
					repoDir: string
					signal: AbortSignal
					logger: {
						info(message: string, properties?: Record<string, unknown>): void
					}
					traceHeaders?: Readonly<Record<string, string>>
					writeResource: (
						spec: string,
						name: string,
						data: Record<string, unknown>,
					) => Promise<{ name: string }>
				},
			) => {
				const input = CreateArgs.parse(args)
				context.logger.info('Creating blog post with Plop')
				const output = await new Promise<string>((resolve, reject) => {
					const child = spawn(
						'node',
						[path.join(context.repoDir, 'other/create-blog.mjs')],
						{
							cwd: context.repoDir,
							signal: context.signal,
							env: {
								...process.env,
								...(context.traceHeaders?.traceparent
									? { TRACEPARENT: context.traceHeaders.traceparent }
									: {}),
								...(context.traceHeaders?.tracestate
									? { TRACESTATE: context.traceHeaders.tracestate }
									: {}),
							},
							stdio: ['pipe', 'pipe', 'pipe'],
						},
					)
					let stdout = ''
					let stderr = ''
					child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
						stdout += chunk
					})
					child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
						stderr += chunk
					})
					child.on('error', reject)
					child.stdin.on('error', reject)
					child.on('close', (code) => {
						if (code !== 0) {
							reject(
								new Error(
									`Plop blog creation failed: ${
										stderr.trim() || `exit ${code}`
									}`,
								),
							)
						} else resolve(stdout)
					})
					child.stdin.end(JSON.stringify(input))
				})
				const post = CreatedPost.parse(JSON.parse(output))
				const handle = await context.writeResource('post', 'created', post)
				context.logger.info('Created blog post at {path}', { path: post.path })
				return { dataHandles: [handle] }
			},
		},
	},
}
