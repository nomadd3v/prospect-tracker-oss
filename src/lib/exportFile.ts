// Capacitor-aware file export. On native, writes to Documents/BuildBridgeProspects/
// and opens the native share sheet. On web, falls back to <a download>.
// Returns a human-readable location hint (for toast UX).

import { isNative } from "./platform";

export interface ExportResult {
  filename: string;
  location: string; // path or "Downloads" hint for toast
}

const SUBDIR = "BuildBridgeProspects";

/** Save `content` as `filename`: native share sheet on Capacitor, a download link on the web. */
export async function exportFile(
  filename: string,
  content: string | Blob,
  mime = "application/octet-stream",
): Promise<ExportResult> {
  if (isNative) {
    const { Filesystem, Directory, Encoding } = await import("@capacitor/filesystem");
    const { Share } = await import("@capacitor/share");

    const data = typeof content === "string" ? content : await blobToBase64(content);
    const encoding = typeof content === "string" ? Encoding.UTF8 : undefined;

    const result = await Filesystem.writeFile({
      path: `${SUBDIR}/${filename}`,
      data,
      directory: Directory.Documents,
      encoding,
      recursive: true,
    });

    try {
      await Share.share({
        title: filename,
        url: result.uri,
        dialogTitle: "Save or share export",
      });
    } catch {
      // user dismissed the sheet — file is still written
    }
    return { filename, location: `Documents/${SUBDIR}/${filename}` };
  }

  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return { filename, location: "Downloads" };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(",")[1] ?? result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
