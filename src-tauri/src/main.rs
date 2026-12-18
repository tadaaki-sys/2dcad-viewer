// Windows アプリ(Tauri 2。Phase 30)の入口。Web 版のビルド(dist)を、そのまま WebView2 の中で動かす。
// Rust 側の処理は持たない。ファイルの読み書きは、Web 版と同じ File System Access API。
// 閉じる前の確認は、画面の側(src/utils/desktopApp.ts)で行う。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("2D CAD の起動に失敗しました");
}
