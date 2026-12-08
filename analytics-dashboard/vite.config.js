import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
// Vite builds the React app and processes the Tailwind styles imported by the frontend entry point.
export default defineConfig({
  plugins: [
    react(),
    tailwindcss()
  ],
})
