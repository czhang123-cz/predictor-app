import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // IMPORTANT: Replace 'predictor-app' with your GitHub repository name if it's different
  base: '/predictor-app/', 
})