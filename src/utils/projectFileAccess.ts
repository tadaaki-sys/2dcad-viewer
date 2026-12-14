// プロジェクトファイルの、ファイルとしての読み書き(Phase 21)。File System Access API(Chrome・Edge)で、同じファイルへの上書き保存をする。
// 使えないブラウザでは、ダウンロード(ブラウザの保存)にする(上書きはできない。毎回、名前を付けて保存になる)。
//
// 安全な書き込み: createWritable は、ブラウザが一時ファイルに書き、close したときに元のファイルと入れ替える
// (途中で失敗・中止すれば、元のファイルは変わらない)。書いたあと、ファイルを読み直して、書いたバイト列と同じことを確かめる。
import { pdfNameFromPattern, sheetValues } from "../core/project/projectInfo";
import type { CadLayout, ProjectInfo } from "../types/cad";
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
const DXF_TYPE: PickerType = { description: "DXF 図面", accept: { "application/dxf": [".dxf"] } };
const PDF_TYPE: PickerType = { description: "PDF", accept: { "application/pdf": [".pdf"] } };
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

/** 保存先を選ぶ(名前を付けて保存)。kind = 保存するファイルの種類(プロジェクトファイル・DXF・PDF)。取り消したら null */
export async function pickSaveTarget(suggestedName: string, kind: "project" | "dxf" | "pdf" = "project"): Promise<FileSystemFileHandle | null> {
  const w = window as PickerWindow;
  if (w.showSaveFilePicker === undefined) throw new Error("このブラウザでは、保存先を選ぶ画面を開けません");
  try {
    return await w.showSaveFilePicker({ suggestedName, types: [kind === "dxf" ? DXF_TYPE : kind === "pdf" ? PDF_TYPE : PROJECT_TYPE], excludeAcceptAllOption: true });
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

/** 書き出す DXF の名前の候補(元の名前の拡張子を外し、「_書き出し.dxf」を付ける。元の DXF と同じ名前にしない) */
/** ファイルの名前に使えない文字(Windows)を「_」にする */
// Windows で、ファイル名に使えない名前(拡張子が付いていても使えない)
const WINDOWS_RESERVED_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i;

function safeFilePart(text: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim().replace(/[. ]+$/, "");
  return WINDOWS_RESERVED_NAME.test(cleaned) ? `_${cleaned}` : cleaned;
}

/** PDF の名前の候補(Phase 25): 「図面名_レイアウト名.pdf」。用紙が 1 枚でなければ「図面名.pdf」 */
export function pdfFileNameFor(drawingName: string, sheetName: string | null): string {
  const base = safeFilePart(drawingName.replace(/\.(dxf|dwg|cadproj)$/i, "")) || "図面";
  const sheet = sheetName === null ? "" : safeFilePart(sheetName);
  return `${sheet === "" ? base : `${base}_${sheet}`}.pdf`;
}

/**
 * PDF の名前の候補(Phase 26): 案件情報の「PDF のファイル名の形」で作る(例: {図番}_{図面名} → 「K-001_配置図.pdf」)。
 * layout は、用紙が 1 枚のレイアウトのとき(図面 1 枚の上書きを使う)。形の項目がどれも空なら、Phase 25 の名前(図面名_レイアウト名.pdf)
 */
export function pdfFileNameFromInfo(info: ProjectInfo, layout: CadLayout | null, drawingName: string, sheetName: string | null): string {
  const fromPattern = safeFilePart(pdfNameFromPattern(info.pdfNamePattern, sheetValues(info, layout), sheetName));
  return fromPattern === "" ? pdfFileNameFor(drawingName, sheetName) : `${fromPattern}.pdf`;
}

export function dxfFileNameFor(name: string): string {
  const base = name.replace(/\.(dxf|dwg|cadproj)$/i, "");
  return `${base.length > 0 ? base : "図面"}_書き出し.dxf`;
}

/** 2つのファイルの扱いが、同じファイルを指すか。調べられない(扱いが無い・ブラウザが対応していない・失敗した)ときは null */
export async function isSameFile(a: FileSystemFileHandle, b: FileSystemFileHandle | null): Promise<boolean | null> {
  if (b === null || typeof a.isSameEntry !== "function") return null;
  try {
    return await a.isSameEntry(b);
  } catch {
    return null;
  }
}

/** ファイルの中身が、bytes とバイト単位で同じか(読めない・まだ無いファイルは false) */
export async function fileHasBytes(handle: FileSystemFileHandle, bytes: Uint8Array): Promise<boolean> {
  try {
    const file = await handle.getFile();
    if (file.size !== bytes.byteLength) return false;
    const actual = new Uint8Array(await file.arrayBuffer());
    for (let i = 0; i < actual.length; i++) if (actual[i] !== bytes[i]) return false;
    return true;
  } catch {
    return false;
  }
}
