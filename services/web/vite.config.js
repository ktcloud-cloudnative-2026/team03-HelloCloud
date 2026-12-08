
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // 구체적인 경로를 먼저 둔다. 로컬 chat은 3000번이고 WebSocket도 넘긴다
      '/api/chat': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        ws: true,
      },
      '/api/boards': {
        target: 'http://localhost:8083',
        changeOrigin: true,
      },
      '/api/calendars': {
        target: 'http://localhost:8084',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://localhost:8081',
        changeOrigin: true,
      },
    },
  },
})
