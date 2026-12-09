// プロジェクトファイルの、ファイルとしての読み書き(Phase 21)。File System Access API(Chrome・Edge)で、同じファイルへの上書き保存をする。
// 使えないブラウザでは、ダウンロード(ブラウザの保存)にする(上書きはできない。毎回、名前を付けて保存になる)。
//
// 安全な書き込み: createWritable は、ブラウザが一時ファイルに書き、close したときに元のファイルと入れ替える
// (途中で失敗・中止すれば、元のファイルは変わらない)。書いたあと、ファイルを読み直して、書いたバイト列と同じことを確かめる。
import { PROJECT_FILE_EXTENSION } from "../core/project/projectFormat";

// File System Access API のうち、TypeScript の標準の型に無いもの
type PickerType = { description: string; accept: Record<string, string[]> };
type PermissionMode = { mode: "read" | "readwrite" };
type PermissionHandle = FileSystemFileHandle & {
  queryPermission?: (descriptor: PermissionMode) => Promise<PermissionState>;
  requestPermission?: (descriptor: PermissionMode) => Promise<PermissionState>;
};
type PickerWindow = Window & {
  showOpenFilePicker?: (options: { types?: PickerType[]; multiple?: boolean; excludeAcceptAllOption?: boolean }) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: { suggestedName?: string; types?: PickerType[]; excludeAcceptAllOption?: boolean }) => Promise<FileSystemFileHandle>;
};

const PROJECT_TYPE: PickerType = { description: "2D CAD プロジェクト", accept: { "application/zip": [PROJECT_FILE_EXTENSION] } };
const DRAWING_TYPE: PickerType = { description: "図面(DXF・DWG・プロジェクト)", accept: { "application/octet-stream": [".dxf", ".dwg", PROJECT_FILE_EXTENSION] } };

/** 上書き保存(File System Access API)が使えるか */
export function canWriteFiles(): boolean {
  const w = window as PickerWindow;
  return typeof w.showSaveFilePicker === "function" && typeof w.showOpenFilePicker === "function";
}

/** 利用者が、ファイルの選択を取り消した */
function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** 開くファイルを選ぶ(上書きのために、ファイルの扱い[handle]も返す)。取り消したら null */
export async function pickFileToOpen(): Promise<{ file: File; handle: FileSystemFileHandle } | null> {
  const w = window as PickerWindow;
  if (w.showOpenFilePicker === undefined) throw new Error("このブラウザでは、ファイルを選ぶ画面を開けません");
  try {
    const [handle] = await w.showOpenFilePicker({ types: [DRAWING_TYPE], multiple: false });
    return { file: await handle.getFile(), handle };
  } catch (error) {
    if (isAbort(error)) return null;
    throw error;
  }
}

/** 保存先を選ぶ(名前を付けて保存)。取り消したら null */
export async function pickSaveTarget(suggestedName: string): Promise<FileSystemFileHandle | null> {
  const w = window as PickerWindow;
  if (w.showSaveFilePicker === undefined) throw new Error("このブラウザでは、保存先を選ぶ画面を開けません");
  try {
    return await w.showSaveFilePicker({ suggestedName, types: [PROJECT_TYPE], excludeAcceptAllOption: true });
  } catch (error) {
    if (isAbort(error)) return null;
    throw error;
  }
}

/**
 * 書き込みの許可を確かめる(無ければ、利用者に尋ねる)。許可されなければ例外。
 * 尋ねるには、利用者の操作(キー・クリック)の直後である必要があるので、保存の処理の最初に呼ぶ
 */
export async function ensureWritePermission(handle: FileSystemFileHandle): Promise<void> {
  const h = handle as PermissionHandle;
  if (h.queryPermission === undefined) return;
  if ((await h.queryPermission({ mode: "readwrite" })) === "granted") return;
  if (h.requestPermission !== undefined && (await h.requestPermission({ mode: "readwrite" })) === "granted") return;
  throw new Error("ファイルへの書き込みが許可されませんでした");
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * ファイルに書き、読み直して確かめる。失敗したら例外(書き込みの途中の失敗では、元のファイルは変わらない)。
 * 読み直した中身が違うとき(ほかのソフトが同時に書いたなど)も、例外にする(このときは、ファイルは書き換わっている)
 */
export async function writeVerified(handle: FileSystemFileHandle, bytes: Uint8Array): Promise<void> {
  await ensureWritePermission(handle);
  const writable = await handle.createWritable({ keepExistingData: false });
  try {
    await writable.write(bytes as Uint8Array<ArrayBuffer>);
    await writable.close();
  } catch (error) {
    // 一時ファイルを捨てる(元のファイルは、そのまま)
    await writable.abort().catch(() => undefined);
    throw error;
  }
  const written = new Uint8Array(await (await handle.getFile()).arrayBuffer());
  if (!sameBytes(written, bytes)) throw new Error("保存したファイルを読み直すと、書いた内容と違いました。もう一度保存してください");
}

/** ダウンロード(ブラウザの保存)で、バイト列をファイルにする。上書き保存が使えないブラウザで使う */
export function downloadBytes(fileName: string, bytes: Uint8Array, mimeType = "application/zip"): void {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 保存するファイルの名前の候補(元の名前の拡張子を、.cadproj にする) */
export function projectFileNameFor(name: string): string {
  const base = name.replace(/\.(dxf|dwg|cadproj)$/i, "");
  return `${base.length > 0 ? base : "図面"}${PROJECT_FILE_EXTENSION}`;
}
