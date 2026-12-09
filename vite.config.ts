import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // 開発サーバーだけの設定: ワーカーの中で使うパッケージは、最初に使われたときに見つかり、ページが読み込み直される
  // (読み込み中・復元中の図面が消える)。はじめから下ごしらえしておく(Phase 21)。本番ビルドには影響しない
  optimizeDeps: {
    include: ['dxf-parser', 'fflate'],
  },
})
