import mammoth from "mammoth";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const ALLOWED_UPLOAD_ACCEPT = ".txt,.docx,.tei,.xml";
const ALLOWED_EXTENSIONS = new Set(["txt", "docx", "tei", "xml"]);

export const ERR_LEGACY_DOC =
  "Please save as .docx first. This older Word format isn't supported. Open it in Word and choose Save As → .docx.";
export const ERR_NO_TEXT =
  "No text found in this file. This file looks like scanned images. Only documents with selectable text can be opened.";
export const ERR_TOO_LARGE =
  "File is too large (max 5 MB). Please split this file into smaller parts and try again.";
export const ERR_UNSUPPORTED =
  "Unsupported file type. Please choose a .txt, .docx, .tei, or .xml file.";
export const ERR_MALFORMED_TEI =
  "This file could not be read. Please check that it is a complete TEI XML file.";
export const SKIPPED_IMAGES_BANNER =
  "Text loaded. Images in this file are hidden.";

// eslint-disable-next-line no-control-regex
const ILLEGAL_XML_CTRL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

export interface LocalReadResult {
  title: string;
  content: string;
  hasSkippedImages: boolean;
}

export function fileExtension(filename: string): string {
  const parts = filename.split(".");
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : "";
}

export function stripExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx > 0 ? filename.slice(0, idx) : filename;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Validate extension and size before opening the consent modal so blocked
 * files fail immediately with plain-English instructions.
 */
export function validateSelectedFile(file: File): string | null {
  const ext = fileExtension(file.name);
  if (ext === "doc") return ERR_LEGACY_DOC;
  if (!ALLOWED_EXTENSIONS.has(ext)) return ERR_UNSUPPORTED;
  if (file.size > MAX_UPLOAD_BYTES) return ERR_TOO_LARGE;
  return null;
}

function readAsText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    return file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read this file."));
    reader.readAsText(file);
  });
}

function readAsArrayBuffer(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    return file.arrayBuffer();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error("Could not read this file."));
    reader.readAsArrayBuffer(file);
  });
}

function extractLocalTeiText(xmlText: string, fallbackTitle: string): LocalReadResult {
  if (!xmlText.trim()) {
    throw new Error(ERR_NO_TEXT);
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error(ERR_MALFORMED_TEI);
  }
  const root = doc.documentElement;
  if (!root || (root.localName !== "TEI" && root.localName !== "teiCorpus")) {
    throw new Error(ERR_MALFORMED_TEI);
  }

  const titleEl = root.querySelector("teiHeader title");
  const title = titleEl?.textContent?.trim() || fallbackTitle;

  const clone = root.cloneNode(true) as Element;
  for (const el of clone.querySelectorAll("teiHeader, standOff")) {
    el.remove();
  }

  const blockEls = Array.from(clone.querySelectorAll("p, l, head, ab"));
  const text =
    blockEls.length > 0
      ? blockEls
          .map((el) => (el.textContent ?? "").replace(/\s+/g, " ").trim())
          .filter(Boolean)
          .join("\n\n")
      : (clone.textContent ?? "").replace(/\s+/g, " ").trim();

  if (!text) {
    throw new Error(ERR_NO_TEXT);
  }
  return { title, content: text, hasSkippedImages: false };
}

/**
 * Open a `.txt`, `.docx`, `.tei`, or `.xml` file purely in the browser for
 * "No, read only" mode — never hits the server (#227).
 */
export async function readLocalFileForReadingOnly(
  file: File,
): Promise<LocalReadResult> {
  const precheckError = validateSelectedFile(file);
  if (precheckError) {
    throw new Error(precheckError);
  }

  const ext = fileExtension(file.name);
  const title = stripExtension(file.name) || file.name;

  if (ext === "txt") {
    const raw = (await readAsText(file)).replace(ILLEGAL_XML_CTRL_RE, "");
    if (!raw.trim()) {
      throw new Error(ERR_NO_TEXT);
    }
    return { title, content: raw, hasSkippedImages: false };
  }

  if (ext === "docx") {
    const arrayBuffer = await readAsArrayBuffer(file);
    let rawText = "";
    let hasSkippedImages = false;
    try {
      const extracted = await mammoth.extractRawText({ arrayBuffer });
      rawText = (extracted.value ?? "").replace(ILLEGAL_XML_CTRL_RE, "");
      if (typeof mammoth.convertToHtml === "function") {
        await mammoth.convertToHtml(
          { arrayBuffer },
          {
            convertImage: mammoth.images.imgElement(async () => {
              hasSkippedImages = true;
              return { src: "" };
            }),
          },
        );
      }
    } catch {
      throw new Error(
        "This Word file could not be read. Please check that it is not damaged and try again.",
      );
    }
    if (!rawText.trim()) {
      throw new Error(ERR_NO_TEXT);
    }
    return { title, content: rawText, hasSkippedImages };
  }

  const xmlText = await readAsText(file);
  return extractLocalTeiText(xmlText, title);
}
