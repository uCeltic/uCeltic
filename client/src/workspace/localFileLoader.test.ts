import { describe, expect, it, vi } from "vitest";
import {
  formatFileSize,
  MAX_UPLOAD_BYTES,
  readLocalFileForReadingOnly,
  validateSelectedFile,
} from "./localFileLoader";

vi.mock("mammoth", () => ({
  default: {
    extractRawText: vi.fn(),
    convertToHtml: vi.fn(),
    images: {
      imgElement: (cb: (image: unknown) => Promise<{ src: string }>) => cb,
    },
  },
}));
import mammoth from "mammoth";
const mockedExtract = vi.mocked(mammoth.extractRawText);
const mockedConvertToHtml = vi.mocked(mammoth.convertToHtml);

function makeFile(name: string, content: string, sizeOverride?: number): File {
  const file = new File([content], name);
  if (sizeOverride !== undefined) {
    Object.defineProperty(file, "size", { value: sizeOverride });
  }
  return file;
}

describe("validateSelectedFile", () => {
  it("rejects legacy .doc files with plain-English instructions", () => {
    const err = validateSelectedFile(makeFile("notes.doc", "hello"));
    expect(err).toBe(
      "Please save as .docx first. This older Word format isn't supported. Open it in Word and choose Save As → .docx.",
    );
  });

  it("rejects files over 5 MB", () => {
    const err = validateSelectedFile(makeFile("big.txt", "a", MAX_UPLOAD_BYTES + 1));
    expect(err).toBe(
      "File is too large (max 5 MB). Please split this file into smaller parts and try again.",
    );
  });

  it("accepts .txt, .docx, .tei, and .xml within 5 MB", () => {
    for (const name of ["a.txt", "b.docx", "c.tei", "d.xml"]) {
      expect(validateSelectedFile(makeFile(name, "hello"))).toBeNull();
    }
  });

  it("formats file sizes cleanly", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(15 * 1024)).toBe("15 KB");
    expect(formatFileSize(2 * 1024 * 1024)).toBe("2.0 MB");
  });
});

describe("readLocalFileForReadingOnly", () => {
  it("reads a .txt file locally and strips extension for title", async () => {
    const result = await readLocalFileForReadingOnly(makeFile("notes.txt", "Hello\nworld"));
    expect(result).toEqual({
      title: "notes",
      content: "Hello\nworld",
      hasSkippedImages: false,
    });
  });

  it("rejects empty .txt files", async () => {
    await expect(
      readLocalFileForReadingOnly(makeFile("blank.txt", "   \n  ")),
    ).rejects.toThrow(
      "No text found in this file. This file looks like scanned images. Only documents with selectable text can be opened.",
    );
  });

  it("reads .docx locally and detects skipped images", async () => {
    mockedExtract.mockResolvedValueOnce({ value: "Word paragraph text", messages: [] });
    mockedConvertToHtml.mockImplementationOnce(async (_input, options) => {
      if (options && typeof options.convertImage === "function") {
        await (options.convertImage as (img: unknown) => Promise<unknown>)({});
      }
      return { value: "<p>Word paragraph text</p>", messages: [] };
    });

    const result = await readLocalFileForReadingOnly(makeFile("study.docx", "zipbytes"));
    expect(result.title).toBe("study");
    expect(result.content).toBe("Word paragraph text");
    expect(result.hasSkippedImages).toBe(true);
  });

  it("rejects image-only .docx files", async () => {
    mockedExtract.mockResolvedValueOnce({ value: "   ", messages: [] });
    mockedConvertToHtml.mockResolvedValueOnce({ value: "", messages: [] });

    await expect(
      readLocalFileForReadingOnly(makeFile("scan.docx", "zipbytes")),
    ).rejects.toThrow(/No text found in this file/);
  });

  it("reads valid .tei locally (skipping teiHeader) and rejects malformed XML", async () => {
    const validTei = `<TEI><teiHeader><fileDesc><titleStmt><title>My Tale</title></titleStmt></fileDesc></teiHeader><text><body><p>First line.</p><p>Second line.</p></body></text></TEI>`;
    const result = await readLocalFileForReadingOnly(makeFile("tale.tei", validTei));
    expect(result.title).toBe("My Tale");
    expect(result.content).toContain("First line.");
    expect(result.content).toContain("Second line.");
    expect(result.content).not.toContain("My Tale");
    expect(result.hasSkippedImages).toBe(false);

    await expect(
      readLocalFileForReadingOnly(makeFile("broken.tei", "<TEI><unclosed>")),
    ).rejects.toThrow(/could not be read/i);

    await expect(
      readLocalFileForReadingOnly(makeFile("other.xml", "<html><body>Hi</body></html>")),
    ).rejects.toThrow(/could not be read/i);
  });
});
