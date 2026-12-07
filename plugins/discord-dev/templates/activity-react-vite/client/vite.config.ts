// Vite config for the Activity client. Docs: https://vite.dev/config/
// Local development through Discord: https://docs.discord.com/developers/activities/development-guides/local-development
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [react()],
	// Read .env from the project root. Only VITE_* variables reach the browser bundle.
	envDir: '..',
	server: {
		port: 5173,
		strictPort: true,
		// The tunnel's public host must be allowed, or Vite answers "host not allowed".
		allowedHosts: ['.trycloudflare.com'],
		// One origin serves both: /api goes to the token server.
		proxy: {
			'/api': { target: 'http://localhost:3001', changeOrigin: true, ws: true },
		},
		// HMR over the HTTPS tunnel and the Discord proxy.
		hmr: { clientPort: 443 },
	},
});
