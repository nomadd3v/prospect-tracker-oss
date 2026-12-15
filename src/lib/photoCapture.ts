// Storefront photo capture: @capacitor/camera on the APK, a
// capture-hinted file input on the web PWA. Either way the result is a ≤1600px
// JPEG, GPS + time stamped, pushed through the durable media queue.

import { Capacitor } from "@capacitor/core";
import { captureFix, type GeoFix } from "./fieldMedia";
import { base64ToBlob, mediaQueue, type QueuedMedia } from "./mediaQueue";
import { generateId } from "./uuid";

const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.75;

/** null = the rep cancelled. Throws on a real failure (permission, camera error). */
export async function pickPhoto(): Promise<Blob | null> {
  if (Capacitor.isNativePlatform()) {
    const { Camera, CameraResultType, CameraSource } = await import("@capacitor/camera");
    const perm = await Camera.checkPermissions();
    if (perm.camera !== "granted") {
      const req = await Camera.requestPermissions({ permissions: ["camera"] });
      if (req.camera !== "granted") {
        throw new Error("Camera permission denied — allow it in Android Settings → Apps → Prospect Tracker");
      }
    }
    try {
      // Base64, not a webPath URI: fetching a _capacitor_file_ URL would go
      // through the CapacitorHttp fetch patch.
      const photo = await Camera.getPhoto({
        source: CameraSource.Camera,
        resultType: CameraResultType.Base64,
        quality: 70,
        width: MAX_EDGE,
        height: MAX_EDGE,
        correctOrientation: true,
        saveToGallery: false,
      });
      if (!photo.base64String) return null;
      return base64ToBlob(photo.base64String, `image/${photo.format === "png" ? "png" : "jpeg"}`);
    } catch (e) {
      if (isCancel(e)) return null;
      throw e;
    }
  }
  const file = await pickFileWeb();
  return file ? downscaleJpeg(file) : null;
}

function isCancel(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  return /cancel/i.test(msg) || /no image picked/i.test(msg);
}

function pickFileWeb(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.setAttribute("capture", "environment");
    input.style.display = "none";
    input.onchange = () => {
      resolve(input.files?.[0] ?? null);
      input.remove();
    };
    // `cancel` fires on modern Chromium when the picker is dismissed.
    input.addEventListener("cancel", () => { resolve(null); input.remove(); });
    document.body.appendChild(input);
    input.click();
  });
}

/** Longest edge → MAX_EDGE, re-encoded as JPEG. Falls back to the original on any canvas failure. */
export async function downscaleJpeg(file: Blob): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, w, h);
    const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", JPEG_QUALITY));
    return out ?? file;
  } catch {
    return file;
  }
}

/**
 * Take a storefront photo and queue it. GPS starts at the tap, concurrently with
 * the camera; the capture time is the moment the photo comes back.
 * Returns null when the rep cancelled.
 */
export async function captureStorefrontPhoto(link: { stopId?: string | null; leadId?: string | null } = {}): Promise<{
  item: QueuedMedia;
  fix: GeoFix | null;
} | null> {
  const fixP = captureFix();
  const blob = await pickPhoto();
  if (!blob) return null;
  const capturedAt = new Date().toISOString();
  const fix = await fixP;
  const q = mediaQueue();
  const item = await q.enqueue(
    {
      id: generateId(),
      kind: "photo",
      mime: blob.type || "image/jpeg",
      bytes: blob.size,
      capturedAt,
      fix,
      stopId: link.stopId ?? null,
      leadId: link.leadId ?? null,
    },
    blob,
  );
  void q.drain();
  return { item, fix };
}
