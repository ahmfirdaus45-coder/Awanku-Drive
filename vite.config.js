import { defineConfig } from 'vite';
import { nodePolyfills } from 'vite-plugin-node-polyfills';

const polyfills = () => nodePolyfills({ globals: { Buffer: true, process: true, global: true } });

export default defineConfig({
  plugins: [polyfills()],
  worker: { format: 'es', plugins: () => [polyfills()] },
  build: { target: 'es2020', chunkSizeWarningLimit: 4000 },
});
