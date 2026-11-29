import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The .ino sketches in /firmware are imported as raw text (single source of truth
  // for both the Arduino IDE and the LMS code inspector).
  assetsInclude: ['**/*.ino'],
  test: { environment: 'node' },
} as any);
