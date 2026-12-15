/**
 * File System Access API hook — auto-save CRM data to a local JSON file.
 * Chrome/Edge only. Graceful fallback for other browsers.
 */

import { useState, useCallback, useRef, useEffect } from "react";

type SyncStatus = "idle" | "saving" | "saved" | "error" | "unsupported";
type PermissionState = "idle" | "needs-permission" | "denied";

// Augment FileSystemFileHandle with permission methods (File System Access API)
interface FileSystemFileHandleWithPermission extends FileSystemFileHandle {
  queryPermission(desc: { mode: "read" | "readwrite" }): Promise<"granted" | "denied" | "prompt">;
  requestPermission(desc: { mode: "read" | "readwrite" }): Promise<"granted" | "denied" | "prompt">;
}

// IndexedDB for persisting file handles across sessions
const DB_NAME = "bb_filesync";
const STORE_NAME = "handles";

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveHandle(handle: FileSystemFileHandle): Promise<void> {
  const db = await openIDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).put(handle, "linkedFile");
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
  });
}

async function loadHandle(): Promise<FileSystemFileHandle | null> {
  const db = await openIDB();
  const tx = db.transaction(STORE_NAME, "readonly");
  const req = tx.objectStore(STORE_NAME).get("linkedFile");
  return new Promise((resolve) => {
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => resolve(null);
  });
}

async function clearHandle(): Promise<void> {
  const db = await openIDB();
  const tx = db.transaction(STORE_NAME, "readwrite");
  tx.objectStore(STORE_NAME).delete("linkedFile");
}

// Detect File System Access API support
const isSupported =
  typeof window !== "undefined" && "showOpenFilePicker" in window;

// Augment window type for File System Access API
interface FileSavePickerOptions { suggestedName?: string; types?: { description: string; accept: Record<string, string[]> }[] }
declare global { interface Window { showOpenFilePicker(opts?: unknown): Promise<FileSystemFileHandle[]>; showSaveFilePicker(opts?: FileSavePickerOptions): Promise<FileSystemFileHandle>; } }

export function useFileSync() {
  const [status, setStatus] = useState<SyncStatus>(isSupported ? "idle" : "unsupported");
  const [fileName, setFileName] = useState<string>("");
  const [permState, setPermState] = useState<PermissionState>("idle");
  const [isLinked, setIsLinked] = useState(false);
  const handleRef = useRef<FileSystemFileHandle | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Restore persisted handle on mount
  const initFromStorage = useCallback(async () => {
    if (!isSupported) return;
    const handle = await loadHandle();
    if (!handle) return;
    try {
      const perm = await (handle as FileSystemFileHandleWithPermission).queryPermission({ mode: "readwrite" });
      if (perm === "granted") {
        handleRef.current = handle;
        setIsLinked(true);
        setFileName(handle.name);
        setStatus("idle");
        setPermState("idle");
      } else {
        handleRef.current = handle;
        setIsLinked(true);
        setFileName(handle.name);
        setPermState("needs-permission");
      }
    } catch {
      // Handle may be stale
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    initFromStorage();
  }, [initFromStorage]);

  const requestAccess = useCallback(async () => {
    if (!handleRef.current) return false;
    try {
      const perm = await (handleRef.current as FileSystemFileHandleWithPermission).requestPermission({ mode: "readwrite" });
      if (perm === "granted") {
        setPermState("idle");
        return true;
      }
      setPermState("denied");
      return false;
    } catch {
      setPermState("denied");
      return false;
    }
  }, []);

  const linkFile = useCallback(async () => {
    if (!isSupported) return;
    try {
      const [handle] = await window.showOpenFilePicker({
        types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
      });
      handleRef.current = handle;
      setIsLinked(true);
      setFileName(handle.name);
      setPermState("idle");
      await saveHandle(handle);
    } catch (err) {
      // AbortError = user cancelled the picker (expected, silent). Anything
      // else (permission revoked mid-flow, disk error, etc.) is unexpected —
      // warn so it isn't silently misreported as a cancel.
      if (err instanceof Error && err.name !== "AbortError") {
        console.warn("File picker failed:", err);
      }
    }
  }, []);

  const createNewFile = useCallback(async () => {
    if (!isSupported) return;
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: "prospect-tracker-data.json",
        types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
      });
      handleRef.current = handle;
      setIsLinked(true);
      setFileName(handle.name);
      setPermState("idle");
      await saveHandle(handle);
    } catch (err) {
      // AbortError = user cancelled the picker (expected, silent). Anything
      // else (permission revoked mid-flow, disk error, etc.) is unexpected —
      // warn so it isn't silently misreported as a cancel.
      if (err instanceof Error && err.name !== "AbortError") {
        console.warn("File picker failed:", err);
      }
    }
  }, []);

  const unlinkFile = useCallback(async () => {
    handleRef.current = null;
    setIsLinked(false);
    setFileName("");
    setStatus("idle");
    setPermState("idle");
    await clearHandle();
  }, []);

  const readFromFile = useCallback(async (): Promise<unknown | null> => {
    if (!handleRef.current) return null;
    try {
      const file = await handleRef.current.getFile();
      const text = await file.text();
      return JSON.parse(text);
    } catch {
      return null;
    }
  }, []);

  const writeToFile = useCallback((payload: unknown) => {
    if (!handleRef.current) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        setStatus("saving");
        const writable = await handleRef.current!.createWritable();
        await writable.write(JSON.stringify(payload, null, 2));
        await writable.close();
        setStatus("saved");
        localStorage.setItem("bb-filesync-at", new Date().toISOString());
      } catch {
        setStatus("error");
      }
    }, 1500);
  }, []);

  const flushWrite = useCallback(async (payload: unknown) => {
    if (!handleRef.current) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    try {
      setStatus("saving");
      const writable = await handleRef.current.createWritable();
      await writable.write(JSON.stringify(payload, null, 2));
      await writable.close();
      setStatus("saved");
    } catch {
      setStatus("error");
    }
  }, []);

  // Cleanup debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, []);

  return {
    status,
    fileName,
    permState,
    isSupported,
    isLinked,
    initFromStorage,
    requestAccess,
    linkFile,
    createNewFile,
    unlinkFile,
    readFromFile,
    writeToFile,
    flushWrite,
  };
}
