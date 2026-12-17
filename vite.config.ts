import { defineConfig } from 'vitest/config';
import { loadEnv, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import model from './scripts/testpack/model.json';

/**
 * 本机运行源码时自动接入模型：密钥写在 .env.local（已被 .gitignore 排除，不会上传），
 * 由本地服务通过 /local-config.json 交给页面，与免安装测试包走同一条路（src/services/localConfig.ts）。
 * 变量名不带 VITE_ 前缀，所以密钥不会被打进 dist；没填密钥时不提供这个地址，页面照常离线演示。
 */
function localModelConfig(apiKey: string): Plugin {
  const serve: Connect.NextHandleFunction = (req, res, next) => {
    if (!apiKey || req.url?.split('?')[0] !== '/local-config.json') return next();
    // 只给本页面用，其他网站发来的请求一律拒绝
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') {
      res.statusCode = 403;
      return res.end();
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ ...model, apiKey }));
  };
  return {
    name: 'underlens-local-model-config',
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    localModelConfig(loadEnv(mode, __dirname, 'DASHSCOPE_').DASHSCOPE_API_KEY?.trim() || ''),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@data': path.resolve(__dirname, 'data'),
    },
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
}));
