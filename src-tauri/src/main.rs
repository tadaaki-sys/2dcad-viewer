// Phase 30a: Web 版のビルド(dist)を、そのまま WebView2 の中で動かす入口。
// 試作の段階 1 では、Rust 側の処理は持たない(ファイルの読み書きも Web 版の仕組みのまま)。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("2D CAD の起動に失敗しました");
}
