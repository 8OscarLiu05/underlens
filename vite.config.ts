import { defineConfig } from 'vitest/config';
import { loadEnv, type Connect, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';
import pkg from './package.json';
import model from './scripts/testpack/model.json';

/**
 * 本机运行源码时自动接入模型：密钥写在 .env.local（已被 .gitignore 排除，不会上传），
 * 由本地服务通过 /local-config.json 交给页面，与免安装测试包走同一条路（src/services/localConfig.ts）。
 * 变量名不带 VITE_ 前缀，所以密钥不会被打进 dist；没填密钥时不提供这个地址，页面照常离线演示。
 */
function localModelConfig(apiKey: string): Plugin {
  const serve: Connect.NextHandleFunction = (req, res, next) => {
    if (!apiKey || req.url?.split('?')[0] !== '/local-config.json') return next();
    // 用手机访问时（npm run dev:phone）同一个 Wi-Fi 里谁都能打开，密钥只给本机，手机上按离线模式用
    if (!/^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress ?? '')) return next();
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

/** 在页面旁边放一份 version.json，供“版本与更新”比对正在运行的是不是最新一版 */
function versionFile(build: string): Plugin {
  const body = JSON.stringify({ version: pkg.version, build });
  return {
    name: 'underlens-version-file',
    configureServer: (server) =>
      void server.middlewares.use((req, res, next) => {
        if (req.url?.split('?')[0] !== '/version.json') return next();
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(body);
      }),
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: body });
    },
  };
}

const BUILD_ID = new Date().toISOString();

export default defineConfig(({ mode }) => ({
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  plugins: [
    react(),
    tailwindcss(),
    versionFile(BUILD_ID),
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
