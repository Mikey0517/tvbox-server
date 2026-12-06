import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 产物由后端挂在 /m/ 下，所以 base 必须是 /m/；
// 接口一律走同源相对路径 /api/...，开发期用 dev server 的代理转发到线上后端。
export default defineConfig({
  base: '/m/',
  plugins: [react()],
  // pinyin-pro / hls.js 都是按需动态加载的：dev 下预打包，避免首次用到时
  // Vite 重新优化依赖导致整页刷新（搜索页会丢输入）。
  optimizeDeps: {
    include: ['pinyin-pro', 'hls.js'],
  },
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
