import type { TEIDoc, TEICatalogEntry, NameEntity } from "../types/tei";
import { csrfHeaders, ensureCsrfToken } from "./csrf";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";

export class UploadError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "UploadError";
    this.status = status;
  }
}

//get all the TEI documents visible to the caller (built-in corpus + own uploads)
export async function listTEIDocs(): Promise<TEICatalogEntry[]> {
  const res = await fetch(`${API_BASE}/tei/`, { credentials: "same-origin" });
  if (!res.ok) {
    throw new Error(`Failed to fetch TEI list: ${res.statusText}`);
  }
  return res.json();
}

//get a single TEI document from the database
export async function fetchTEIDoc(id: number): Promise<TEIDoc> {
  const res = await fetch(`${API_BASE}/tei/${id}/`, {
    credentials: "same-origin",
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch TEI document: ${id}`);
  }
  return res.json();
}

// Upload a user-owned .txt, .docx, .tei, or .xml file for server-side search (#227).
export async function uploadTEIDoc(file: File): Promise<TEIDoc> {
  await ensureCsrfToken();
  const body = new FormData();
  body.append("file", file);

  const res = await fetch(`${API_BASE}/tei/upload/`, {
    method: "POST",
    credentials: "same-origin",
    headers: csrfHeaders(),
    body,
  });

  if (!res.ok) {
    let message = "Could not upload this file. Please try again.";
    try {
      const data = (await res.json()) as { error?: string; detail?: string };
      if (typeof data.error === "string" && data.error.trim()) {
        message = data.error;
      } else if (typeof data.detail === "string" && data.detail.trim()) {
        message = data.detail;
      }
    } catch {
      // Keep plain-English fallback message.
    }
    throw new UploadError(message, res.status);
  }

  return res.json();
}

// Delete one of the signed-in user's own uploaded documents (#227).
export async function deleteTEIDoc(id: number): Promise<void> {
  await ensureCsrfToken();
  const res = await fetch(`${API_BASE}/tei/${id}/`, {
    method: "DELETE",
    credentials: "same-origin",
    headers: csrfHeaders(),
  });
  if (!res.ok) {
    throw new Error(`Failed to delete document ${id}: ${res.status}`);
  }
}

// The corpus-wide name register the Tag Filter's menu is built from (#163).
// Whole and unnarrowed: it belongs to the corpus rather than to a request, and
// which of its entries are on offer depends on which columns are open — a
// question already answered on this side.
export async function listNameEntities(): Promise<NameEntity[]> {
  const res = await fetch(`${API_BASE}/tei/names/`);
  if (!res.ok) {
    throw new Error(`Failed to fetch the name register: ${res.statusText}`);
  }
  return res.json();
}
