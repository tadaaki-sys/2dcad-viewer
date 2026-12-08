/** 文字列を、ファイルとしてダウンロードさせる(ブラウザの保存)。ブロックライブラリの書き出し・属性の CSV(Phase 20d)で使う */
export function downloadTextFile(fileName: string, text: string, mimeType: string): void {
  const blob = new Blob([text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
