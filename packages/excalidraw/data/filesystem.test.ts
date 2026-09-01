import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fileOpen as nativeFileOpen } from "browser-fs-access";

import {
  fileOpen,
  getFileFromHandle,
  isFilesystemPermissionError,
  resetNativeFileOpenFallback,
} from "./filesystem";

vi.mock("browser-fs-access", () => ({
  fileOpen: vi.fn(),
  fileSave: vi.fn(),
  supported: true,
}));

const nativeFileOpenMock = vi.mocked(nativeFileOpen);

const permissionError = () =>
  new DOMException(
    "Failed to execute 'getFile' on 'FileSystemFileHandle': The request is not allowed by the user agent or the platform in the current context.",
    "NotAllowedError",
  );

const stubUserActivation = (isActive: boolean) => {
  Object.defineProperty(navigator, "userActivation", {
    configurable: true,
    value: { isActive, hasBeenActive: true },
  });
};

const mockFileInputPicker = (file: File) => {
  const originalCreateElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tagName, options) => {
    const element = originalCreateElement(tagName, options);
    if (tagName !== "input") {
      return element;
    }

    vi.spyOn(element, "click").mockImplementation(() => {
      Object.defineProperty(element, "files", {
        configurable: true,
        value: [file],
      });
      element.dispatchEvent(new Event("change"));
    });

    return element;
  });
};

describe("isFilesystemPermissionError", () => {
  it("matches NotAllowedError", () => {
    expect(isFilesystemPermissionError(permissionError())).toBe(true);
  });

  it("matches SecurityError", () => {
    expect(
      isFilesystemPermissionError(new DOMException("blocked", "SecurityError")),
    ).toBe(true);
  });

  it("does not match AbortError (user cancel)", () => {
    expect(
      isFilesystemPermissionError(
        new DOMException("The user aborted a request.", "AbortError"),
      ),
    ).toBe(false);
  });

  it("does not match generic errors", () => {
    expect(isFilesystemPermissionError(new Error("nope"))).toBe(false);
    expect(isFilesystemPermissionError("nope")).toBe(false);
    expect(isFilesystemPermissionError(null)).toBe(false);
  });
});

describe("getFileFromHandle", () => {
  it("requests permission when it is not already granted", async () => {
    const file = new File(["{}"], "drawing.excalidraw", {
      type: "application/json",
    });
    const handle = {
      name: "drawing.excalidraw",
      queryPermission: vi.fn().mockResolvedValue("prompt"),
      requestPermission: vi.fn().mockResolvedValue("granted"),
      getFile: vi.fn().mockResolvedValue(file),
    } as unknown as FileSystemFileHandle;

    const result = await getFileFromHandle(handle);

    expect(result.name).toBe("drawing.excalidraw");
    expect(result.handle).toBe(handle);
    expect(handle.getFile).toHaveBeenCalledTimes(1);
  });

  it("throws NotAllowedError when permission is denied", async () => {
    const handle = {
      queryPermission: vi.fn().mockResolvedValue("denied"),
      requestPermission: vi.fn().mockResolvedValue("denied"),
      getFile: vi.fn(),
    } as unknown as FileSystemFileHandle;

    await expect(getFileFromHandle(handle)).rejects.toMatchObject({
      name: "NotAllowedError",
    });
    expect(handle.getFile).not.toHaveBeenCalled();
  });
});

describe("fileOpen", () => {
  beforeEach(() => {
    resetNativeFileOpenFallback();
    nativeFileOpenMock.mockReset();
    stubUserActivation(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetNativeFileOpenFallback();
  });

  it("returns the file from the native picker", async () => {
    const file = new File(["{}"], "drawing.excalidraw", {
      type: "application/json",
    });
    nativeFileOpenMock.mockResolvedValue(file);

    const result = await fileOpen({ description: "Excalidraw files" });

    expect(result.name).toBe("drawing.excalidraw");
    expect(nativeFileOpenMock).toHaveBeenCalledTimes(1);
  });

  it("falls back to the input picker when getFile is blocked and a user gesture remains", async () => {
    const file = new File(["{}"], "drawing.excalidraw", {
      type: "application/json",
    });
    nativeFileOpenMock.mockRejectedValue(permissionError());
    mockFileInputPicker(file);

    const result = await fileOpen({ description: "Excalidraw files" });

    expect(result.name).toBe("drawing.excalidraw");
  });

  it("does not fall back when the user cancels the native picker", async () => {
    const createElementSpy = vi.spyOn(document, "createElement");
    nativeFileOpenMock.mockRejectedValue(
      new DOMException("The user aborted a request.", "AbortError"),
    );

    await expect(
      fileOpen({ description: "Excalidraw files" }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(createElementSpy).not.toHaveBeenCalled();
  });

  it("asks the user to retry when the native picker consumed the user gesture", async () => {
    nativeFileOpenMock.mockRejectedValue(permissionError());
    stubUserActivation(false);

    await expect(fileOpen({ description: "Excalidraw files" })).rejects.toThrow(
      /blocked access to the local file system/i,
    );
  });

  it("uses the input picker on the next attempt after the native API was blocked", async () => {
    const file = new File(["{}"], "drawing.excalidraw", {
      type: "application/json",
    });
    nativeFileOpenMock.mockRejectedValue(permissionError());
    stubUserActivation(false);

    await expect(fileOpen({ description: "Excalidraw files" })).rejects.toThrow(
      /blocked access to the local file system/i,
    );

    mockFileInputPicker(file);
    const result = await fileOpen({ description: "Excalidraw files" });

    expect(result.name).toBe("drawing.excalidraw");
    expect(nativeFileOpenMock).toHaveBeenCalledTimes(1);
  });
});
