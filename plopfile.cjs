const fs = require('fs')
const path = require('path')
const matter = require('gray-matter')

function formatDate(date) {
	var d = new Date(date),
		month = '' + (d.getMonth() + 1),
		day = '' + d.getDate(),
		year = d.getFullYear()

	if (month.length < 2) month = '0' + month
	if (day.length < 2) day = '0' + day

	return [year, month, day].join('-')
}

// Helper function to safely extract tags
function extractTags(files) {
	const tagMap = new Map()

	for (const file of files) {
		const tag = file.frontmatter?.tag?.toLowerCase()
		if (tag && !tagMap.has(tag)) {
			tagMap.set(tag, 1)
		} else if (tag) {
			tagMap.set(tag, (tagMap.get(tag) || 1) + 1)
		}
	}

	return tagMap
}

// Function to recursively read .mdx files and extract frontmatter
function getMdxFilesWithFrontmatter(directory) {
	const results = []

	function traverseDirectory(currentPath) {
		try {
			const items = fs.readdirSync(currentPath)

			for (const item of items) {
				const fullPath = path.join(currentPath, item)

				try {
					const stat = fs.statSync(fullPath)

					if (stat.isDirectory()) {
						traverseDirectory(fullPath)
					} else if (path.extname(item) === '.mdx') {
						const fileContent = fs.readFileSync(fullPath, 'utf8')
						const { data: frontmatter, content } = matter(fileContent)

						results.push({
							filePath: fullPath,
							relativePath: path.relative(directory, fullPath),
							frontmatter: frontmatter || {},
							content,
						})
					}
				} catch (fileError) {
					console.warn(
						`Warning: Could not process ${fullPath}:`,
						fileError.message,
					)
				}
			}
		} catch (dirError) {
			console.warn(
				`Warning: Could not read directory ${currentPath}:`,
				dirError.message,
			)
		}
	}

	if (fs.existsSync(directory)) {
		traverseDirectory(directory)
	} else {
		console.warn(`Warning: Directory ${directory} does not exist`)
	}

	return results
}

// Extract and combine tags
const tagFiles = extractTags(
	getMdxFilesWithFrontmatter(path.join(__dirname, 'content')),
)
const tags = new Set([...tagFiles])
const tagsChoices = [...tags].sort()

const maxWidth = Math.max(
	...tagsChoices.map(([, value]) => String(value).length),
)
const terminalRows = process.stdout.rows || 24
const minimumTagPageSize = 5
const promptPadding = 8
const tagPageSize = Math.min(
	tagsChoices.length + 1,
	Math.max(minimumTagPageSize, terminalRows - promptPadding),
)

const now = formatDate(Date.now())
module.exports = async (plop) => {
	const { default: autocompletePrompt } =
		await import('inquirer-autocomplete-prompt')
	plop.setPrompt('autocomplete', autocompletePrompt)
	// JSON strings are valid YAML scalars and preserve punctuation and newlines.
	plop.setHelper('yamlString', (value) => JSON.stringify(value))
	plop.setHelper('isDefined', (value) => value !== undefined)
	plop.setGenerator('til', {
		description: 'Create a brand new TIL',
		prompts: [
			{
				type: 'input',
				name: 'title',
				message: 'What is your TIL title',
			},
			{
				default: now,
				type: 'input',
				name: 'date',
				message: 'What is the date of this TIL',
			},
			{
				type: 'autocomplete',
				name: 'tag',
				message:
					'What tag is this TIL associated with? (type to filter or create new)',
				emptyText: 'No matching tags — press Enter to create this tag',
				source: function (_answers, input) {
					const inputValue = (input || '').trim()
					const query = inputValue.toLowerCase()
					const matches = tagsChoices
						.filter(([tag]) => tag.toLowerCase().includes(query))
						.map(([tag, count]) => ({
							name: `${String(count).padEnd(maxWidth)} | ${tag}`,
							value: tag,
						}))

					if (
						inputValue &&
						!tagsChoices.some(([tag]) => tag.toLowerCase() === query)
					) {
						matches.push({
							name: `Create new tag "${inputValue}"`,
							value: inputValue,
						})
					}

					return Promise.resolve(matches)
				},
				pageSize: tagPageSize,
			},
			{
				type: 'editor',
				name: 'content',
				message:
					'Write your TIL markdown body. Save and close the editor when done.',
				default: '',
			},
		],
		actions: [
			{
				// Add a new file
				type: 'add',
				// Path for the new file
				path: 'content/til/{{ date }}-{{ dashCase title }}/{{ date }}-{{ dashCase title }}.mdx',
				// Handlebars template used to generate content of new file
				templateFile: 'plop-templates/til.mdx.hbs',
			},
		],
	})
	plop.setGenerator('blog', {
		description: 'Create a numbered blog draft with supplied MDX',
		prompts: [
			{ type: 'input', name: 'title', message: 'What is your blog title?' },
			{
				type: 'input',
				name: 'date',
				message: 'What is the date of this post?',
				default: now,
			},
			{
				type: 'input',
				name: 'tag',
				message: 'What tag is this post associated with?',
			},
			{
				type: 'editor',
				name: 'content',
				message: 'Write your MDX body. Save and close the editor when done.',
			},
			{
				type: 'confirm',
				name: 'draft',
				message: 'Keep this post as a draft?',
				default: true,
			},
			...['description', 'subtitle', 'hero'].map((name) => ({
				type: 'input',
				name,
				message: `Optional ${name} (leave blank to skip):`,
				filter: (value) => value || undefined,
			})),
		],
		actions: (answers) => {
			const slug = plop.renderString('{{ dashCase title }}', answers)
			if (!slug)
				throw new Error('Invalid blog input: title must produce a slug')
			const directory = path.join(plop.getDestBasePath(), 'content/blog')
			const entries = fs.existsSync(directory)
				? fs.readdirSync(directory, { withFileTypes: true })
				: []
			const numbers = entries
				.filter((entry) => entry.isDirectory())
				.map((entry) => Number(/^(\d+)-/.exec(entry.name)?.[1] || 0))
			const number = String(Math.max(0, ...numbers) + 1).padStart(2, '0')
			// Reserve this folder exclusively, including across concurrent processes.
			fs.mkdirSync(directory, { recursive: true })
			fs.mkdirSync(path.join(directory, `${number}-${slug}`))
			return [
				{
					type: 'add',
					path: `content/blog/${number}-${slug}/index.mdx`,
					templateFile: 'plop-templates/blog.mdx.hbs',
					data: { draft: true },
				},
			]
		},
	})
}
