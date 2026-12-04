import { createRequestHandler, type ServerBuild } from 'react-router'
import { expect, it } from 'vite-plus/test'
import config from '../../react-router.config'
import { action } from '~/routes/action.theme-switcher'
import { getThemeFromCookie } from '~/utils/theme.server'

const build: ServerBuild = {
	allowedActionOrigins: config.allowedActionOrigins,
	entry: {
		module: {
			default() {
				throw new Error('Expected a data request')
			},
		},
	},
	routes: {
		root: { id: 'root', path: '/', module: { default: () => null } },
		theme: {
			id: 'theme',
			parentId: 'root',
			path: 'action/theme-switcher',
			module: { action, default: () => null },
		},
	},
	assets: {
		entry: { imports: [], module: '' },
		routes: {},
		url: '',
		version: '',
	},
	publicPath: '/',
	assetsBuildDirectory: '',
	future: {},
	ssr: true,
	isSpaMode: false,
	prerender: [],
	routeDiscovery: { mode: 'initial', manifestPath: '/__manifest' },
}

const handleRequest = createRequestHandler(build, 'test')

function submitTheme(origin: string, theme: string) {
	return handleRequest(
		new Request('http://taranveerbains.ca/action/theme-switcher.data', {
			method: 'POST',
			headers: { origin },
			body: new URLSearchParams({ theme }),
		}),
	)
}

it.each(['dark', 'light'])(
	'saves %s from the public HTTPS origin behind Fly',
	async (theme) => {
		const response = await submitTheme('https://taranveerbains.ca', theme)

		expect(response.status).toBe(200)
		const cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''
		expect(cookie).toMatch(/^theme=/)
		const nextRequest = new Request('https://taranveerbains.ca/blog', {
			headers: { cookie },
		})
		await expect(getThemeFromCookie(nextRequest)).resolves.toBe(theme)
	},
)

it('rejects a theme submission from an unrelated origin', async () => {
	const response = await submitTheme('https://unrelated.example', 'dark')

	expect(response.status).toBe(400)
	expect(response.headers.has('set-cookie')).toBe(false)
})
