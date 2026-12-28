import { defineConfig } from 'vite';
import tailwind from '@tailwindcss/vite';

export default defineConfig({
  plugins: [tailwind()],
  server: { port: 8080, strictPort: true },
  preview: { port: 8080, strictPort: true },
  resolve: { dedupe: ['react', 'react-dom'] },
});
