import {
  fileOpen as _fileOpen,
  fileSave as _fileSave,
  supported as nativeFileSystemSupported,
} from "browser-fs-access";

import { MIME_TYPES } from "@excalidraw/common";

import { normalizeFile } from "./blob";

type FILE_EXTENSION = Exclude<keyof typeof MIME_TYPES, "binary">;

const FILE_OPEN_BLOCKED_MESSAGE =
  "Couldn't open the file. Your browser blocked access to the local file system. Try opening the file again.";

// Once the File System Access API is present but blocked (policy, missing
// user activation, getFile() permission), skip it for the rest of the session
// so the next Open click uses the <input type="file"> picker directly.
let skipNativeFileOpen = false;

export const isFilesystemPermissionError = (error: unknown): boolean => {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error.name === "NotAllowedError" || error.name === "SecurityError")
  );
};

const hasTransientUserActivation = () => {
  const userActivation = (
    navigator as Navigator & { userActivation?: { isActive: boolean } }
  ).userActivation;
  // Unknown API support: try the fallback picker rather than giving up.
  if (!userActivation) {
    return true;
  }
  return userActivation.isActive;
};

/** @internal */
export const resetNativeFileOpenFallback = () => {
  skipNativeFileOpen = false;
};

type FileSystemHandleWithPermission = FileSystemFileHandle & {
  queryPermission?: (descriptor?: {
    mode?: "read" | "readwrite";
  }) => Promise<PermissionState>;
  requestPermission?: (descriptor?: {
    mode?: "read" | "readwrite";
  }) => Promise<PermissionState>;
};

export const getFileFromHandle = async (
  handle: FileSystemFileHandle,
): Promise<File> => {
  const permissionHandle = handle as FileSystemHandleWithPermission;
  if (typeof permissionHandle.queryPermission === "function") {
    const descriptor = { mode: "read" as const };
    const permission = await permissionHandle.queryPermission(descriptor);
    if (
      permission !== "granted" &&
      typeof permissionHandle.requestPermission === "function"
    ) {
      const requested = await permissionHandle.requestPermission(descriptor);
      if (requested !== "granted") {
        throw new DOMException(
          "The user did not grant permission to read the file.",
          "NotAllowedError",
        );
      }
    }
  }

  const file = await handle.getFile();
  file.handle = handle;
  return file;
};

const fileOpenWithInput = <M extends boolean | undefined = false>(opts: {
  mimeTypes?: string[];
  extensions?: string[];
  multiple?: M;
}): Promise<M extends false | undefined ? File : File[]> => {
  type RetType = M extends false | undefined ? File : File[];

  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = !!opts.multiple;
    const accept = [...(opts.mimeTypes ?? []), ...(opts.extensions ?? [])].join(
      ",",
    );
    if (accept) {
      input.accept = accept;
    }
    input.style.display = "none";
    document.body.append(input);

    const cleanup = () => input.remove();

    input.addEventListener("cancel", () => {
      cleanup();
      reject(new DOMException("The user aborted a request.", "AbortError"));
    });

    input.addEventListener("change", () => {
      const files = input.files;
      cleanup();
      if (!files?.length) {
        reject(new DOMException("The user aborted a request.", "AbortError"));
        return;
      }
      resolve((opts.multiple ? Array.from(files) : files[0]) as RetType);
    });

    try {
      if ("showPicker" in HTMLInputElement.prototype) {
        input.showPicker();
      } else {
        input.click();
      }
    } catch (error) {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
};

const normalizeOpenedFiles = async (files: File | File[]) => {
  if (Array.isArray(files)) {
    return Promise.all(files.map((file) => normalizeFile(file)));
  }
  return normalizeFile(files);
};

export const fileOpen = async <M extends boolean | undefined = false>(opts: {
  extensions?: FILE_EXTENSION[];
  description: string;
  multiple?: M;
}): Promise<M extends false | undefined ? File : File[]> => {
  type RetType = M extends false | undefined ? File : File[];

  const mimeTypes = opts.extensions?.reduce((mimeTypes, type) => {
    mimeTypes.push(MIME_TYPES[type]);

    return mimeTypes;
  }, [] as string[]);

  const extensions = opts.extensions?.reduce((acc, ext) => {
    if (ext === "jpg") {
      return acc.concat(".jpg", ".jpeg");
    }
    return acc.concat(`.${ext}`);
  }, [] as string[]);

  const openWithInput = async () => {
    return (await normalizeOpenedFiles(
      await fileOpenWithInput({
        mimeTypes,
        extensions,
        multiple: opts.multiple ?? false,
      }),
    )) as RetType;
  };

  if (!skipNativeFileOpen && nativeFileSystemSupported) {
    try {
      const files = await _fileOpen({
        description: opts.description,
        extensions,
        mimeTypes,
        multiple: opts.multiple ?? false,
      });
      return (await normalizeOpenedFiles(files)) as RetType;
    } catch (error) {
      if ((error as { name?: string })?.name === "AbortError") {
        throw error;
      }
      if (isFilesystemPermissionError(error)) {
        skipNativeFileOpen = true;
        // showOpenFilePicker / getFile() consume the user gesture. Only
        // fall back immediately if we can still open a picker; otherwise
        // the next Open click uses the input-based path.
        if (hasTransientUserActivation()) {
          return openWithInput();
        }
        throw new Error(FILE_OPEN_BLOCKED_MESSAGE);
      }
      throw error;
    }
  }

  return openWithInput();
};

export const fileSave = (
  blob: Blob | Promise<Blob>,
  opts: {
    /** supply without the extension */
    name: string;
    /** file extension */
    extension: FILE_EXTENSION;
    mimeTypes?: string[];
    description: string;
    /** existing FileSystemFileHandle */
    fileHandle?: FileSystemFileHandle | null;
  },
) => {
  return _fileSave(
    blob,
    {
      fileName: `${opts.name}.${opts.extension}`,
      description: opts.description,
      extensions: [`.${opts.extension}`],
      mimeTypes: opts.mimeTypes,
    },
    opts.fileHandle,
    false,
  );
};

export { nativeFileSystemSupported };
