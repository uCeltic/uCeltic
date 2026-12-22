import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import UploadConsentModal from "./UploadConsentModal";

function makeFile(name = "notes.docx", size = 12 * 1024): File {
  const file = new File(["sample"], name);
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("UploadConsentModal (#227)", () => {
  it("renders non-technical copy, filename + size subtitle, and privacy disclaimer", () => {
    render(
      <MemoryRouter>
        <UploadConsentModal
          file={makeFile("notes.docx", 12 * 1024)}
          isAuthenticated={true}
          busy={false}
          error={null}
          onEnableSearch={vi.fn()}
          onReadOnly={vi.fn()}
          onCancel={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText("Search inside this document?")).toBeInTheDocument();
    expect(screen.getByText("notes.docx · 12 KB")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Uploads a copy to our server so you can search it. (You can delete it anytime.)",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Always keep your own copy. Do not upload private files or rely on uCeltic for storage.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Stays on your computer only. Cannot be searched."),
    ).toBeInTheDocument();

    // Must avoid technical jargon in all user-facing text.
    const bodyText = document.body.textContent ?? "";
    expect(bodyText).not.toMatch(/\b(database|OCR|fuzzy search|binary|TEI schema)\b/i);
  });

  it("calls onReadOnly when 'No, read only' is chosen", () => {
    const onEnableSearch = vi.fn();
    const onReadOnly = vi.fn();

    render(
      <MemoryRouter>
        <UploadConsentModal
          file={makeFile()}
          isAuthenticated={false}
          busy={false}
          error={null}
          onEnableSearch={onEnableSearch}
          onReadOnly={onReadOnly}
          onCancel={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /No, read only/i }));
    expect(onReadOnly).toHaveBeenCalledOnce();
    expect(onEnableSearch).not.toHaveBeenCalled();
  });

  it("prompts sign-in instead of uploading when logged out and 'Yes, enable search' is chosen", () => {
    const onEnableSearch = vi.fn();

    render(
      <MemoryRouter>
        <UploadConsentModal
          file={makeFile()}
          isAuthenticated={false}
          busy={false}
          error={null}
          onEnableSearch={onEnableSearch}
          onReadOnly={vi.fn()}
          onCancel={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Yes, enable search/i }));

    expect(onEnableSearch).not.toHaveBeenCalled();
    const signInLink = screen.getByRole("link", { name: /Sign in/i });
    expect(signInLink).toHaveAttribute("href", "/account/login");
  });

  it("calls onEnableSearch when logged in and 'Yes, enable search' is chosen", () => {
    const onEnableSearch = vi.fn();

    render(
      <MemoryRouter>
        <UploadConsentModal
          file={makeFile()}
          isAuthenticated={true}
          busy={false}
          error={null}
          onEnableSearch={onEnableSearch}
          onReadOnly={vi.fn()}
          onCancel={vi.fn()}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Yes, enable search/i }));
    expect(onEnableSearch).toHaveBeenCalledOnce();
  });

  it("uses local-only copy without remote-server privacy warning or sign-in prompt in desktop mode (#230)", () => {
    const onEnableSearch = vi.fn();
    const onReadOnly = vi.fn();

    render(
      <MemoryRouter>
        <UploadConsentModal
          file={makeFile("field-notes.docx", 24 * 1024)}
          isAuthenticated={false}
          desktopMode={true}
          busy={false}
          error={null}
          onEnableSearch={onEnableSearch}
          onReadOnly={onReadOnly}
          onCancel={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(
      screen.getByText(
        "Saves a searchable copy on this computer so you can search it. (You can delete it anytime.)",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/uploads a copy to our server/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/do not upload private files/i)).not.toBeInTheDocument();

    // Clicking "Yes, enable search" succeeds directly with no sign-in prompt even if authStatus hasn't settled.
    fireEvent.click(screen.getByRole("button", { name: /Yes, enable search/i }));
    expect(onEnableSearch).toHaveBeenCalledOnce();
    expect(screen.queryByRole("link", { name: /Sign in/i })).not.toBeInTheDocument();

    // "No, read only" remains available and functional.
    fireEvent.click(screen.getByRole("button", { name: /No, read only/i }));
    expect(onReadOnly).toHaveBeenCalledOnce();
  });
});
