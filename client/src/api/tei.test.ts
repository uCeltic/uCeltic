import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteTEIDoc, listTEIDocs, UploadError, uploadTEIDoc } from "./tei";

describe("tei API client (#227)", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    document.cookie = "csrftoken=test-csrf-token";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    document.cookie = "csrftoken=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  });

  it("sends credentials on listTEIDocs so user uploads are included when signed in", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify([]), { status: 200 }),
    );
    await listTEIDocs();
    expect(fetchMock).toHaveBeenCalledWith("/api/tei/", {
      credentials: "same-origin",
    });
  });

  it("uploads a file via multipart POST with CSRF header and returns parsed TEIDoc", async () => {
    const payload = { id: 42, title: "notes", is_user_upload: true, has_skipped_images: false };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(payload), { status: 201 }),
    );

    const file = new File(["hello"], "notes.txt", { type: "text/plain" });
    const res = await uploadTEIDoc(file);

    expect(res).toEqual(payload);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/tei/upload/");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("same-origin");
    expect(init.headers).toEqual({ "X-CSRFToken": "test-csrf-token" });
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("surfaces server plain-English error messages as UploadError", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "Upload limit reached (20 files). Delete an older upload in My Uploads to add a new one.",
        }),
        { status: 400 },
      ),
    );

    const file = new File(["hello"], "notes.txt");
    await expect(uploadTEIDoc(file)).rejects.toThrow(UploadError);
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: "Upload limit reached (20 files). Delete an older upload in My Uploads to add a new one.",
        }),
        { status: 400 },
      ),
    );
    await expect(uploadTEIDoc(file)).rejects.toThrow(/Upload limit reached \(20 files\)/);
  });

  it("sends authenticated DELETE with CSRF header on deleteTEIDoc", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await deleteTEIDoc(42);
    expect(fetchMock).toHaveBeenCalledWith("/api/tei/42/", {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "X-CSRFToken": "test-csrf-token" },
    });
  });
});
