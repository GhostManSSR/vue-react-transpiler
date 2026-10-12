import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
    plugins: [
        react(),
        {
            name: 'playground-user-api',
            configureServer(server) {
                server.middlewares.use('/api/users', (_request, response) => {
                    response.setHeader('Content-Type', 'application/json')
                    response.end(JSON.stringify({
                        id: 1,
                        name: 'Ada Lovelace',
                    }))
                })
            },
        },
    ],
})
