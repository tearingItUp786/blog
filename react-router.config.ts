import { type Config } from '@react-router/dev/config'

export default {
	// Fly terminates HTTPS before forwarding requests to Express over HTTP.
	allowedActionOrigins: ['taranveerbains.ca'],
} satisfies Config
