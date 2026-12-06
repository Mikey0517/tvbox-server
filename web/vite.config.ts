import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 产物由后端挂在 /m/ 下，所以 base 必须是 /m/；
// 接口一律走同源相对路径 /api/...，开发期用 dev server 的代理转发到线上后端。
export default defineConfig({
  base: '/m/',
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: 'https://tvbox.mikeyxu.top:8443',
        changeOrigin: true,
        secure: false,
      },
    },
  },
  build: {
    target: 'es2019',
    cssTarget: 'chrome87',
  },
});
