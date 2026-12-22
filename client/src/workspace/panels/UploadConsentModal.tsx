import { useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { formatFileSize } from "../localFileLoader";

interface UploadConsentModalProps {
  file: File;
  isAuthenticated: boolean;
  desktopMode?: boolean;
  busy: boolean;
  error: string | null;
  onEnableSearch: () => void;
  onReadOnly: () => void;
  onCancel: () => void;
}

/**
 * Low-cognitive-load consent modal shown when a user picks a valid file via
 * Works → My Uploads → + Upload File (#227).
 *
 * Uses short, non-technical English and clearly states the privacy trade-off
 * between uploading for search vs opening locally for reading only.
 */
export default function UploadConsentModal({
  file,
  isAuthenticated,
  desktopMode = false,
  busy,
  error,
  onEnableSearch,
  onReadOnly,
  onCancel,
}: UploadConsentModalProps) {
  const [showSignInPrompt, setShowSignInPrompt] = useState(false);
  const inRouter = useInRouterContext();

  function handleEnableSearchClick() {
    if (!desktopMode && !isAuthenticated) {
      setShowSignInPrompt(true);
      return;
    }
    onEnableSearch();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-consent-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
    >
      <div className="w-full max-w-md rounded-lg border border-[#D8D4C3] bg-white p-6 shadow-lg">
        <h2
          id="upload-consent-title"
          className="text-lg font-semibold text-[#52524F]"
        >
          Search inside this document?
        </h2>
        <p className="mt-1 truncate text-sm text-[#6B6B67]">
          {file.name} · {formatFileSize(file.size)}
        </p>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {error}
          </p>
        )}

        <div className="mt-4 space-y-3">
          <div>
            <button
              type="button"
              disabled={busy}
              onClick={handleEnableSearchClick}
              className="w-full rounded-md border border-[#52524F] bg-[#52524F] px-4 py-3 text-left text-white cursor-pointer transition-colors hover:bg-[#3f3f3c] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <div className="text-sm font-medium">
                {busy
                  ? desktopMode
                    ? "Saving…"
                    : "Uploading…"
                  : "Yes, enable search"}
              </div>
              <div className="mt-0.5 text-xs text-white/85">
                {desktopMode
                  ? "Saves a searchable copy on this computer so you can search it. (You can delete it anytime.)"
                  : "Uploads a copy to our server so you can search it. (You can delete it anytime.)"}
              </div>
            </button>
            {showSignInPrompt && !desktopMode && !isAuthenticated && (
              <div
                role="status"
                className="mt-2 rounded-md border border-[#D8D4C3] bg-[#F5F1DF] px-3 py-2 text-xs text-[#52524F]"
              >
                <p>Sign in first to save and search your own files.</p>
                <div className="mt-1.5">
                  {inRouter ? (
                    <Link
                      to="/account/login"
                      className="font-medium text-[#52524F] underline hover:text-[#3f3f3c]"
                    >
                      Sign in
                    </Link>
                  ) : (
                    <a
                      href="/account/login"
                      className="font-medium text-[#52524F] underline hover:text-[#3f3f3c]"
                    >
                      Sign in
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onReadOnly}
            className="w-full rounded-md border border-[#D8D4C3] bg-white px-4 py-3 text-left text-[#52524F] cursor-pointer transition-colors hover:bg-[#F0EEE6] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <div className="text-sm font-medium">No, read only</div>
            <div className="mt-0.5 text-xs text-[#6B6B67]">
              {desktopMode
                ? "Opens for reading only without saving a copy. Cannot be searched."
                : "Stays on your computer only. Cannot be searched."}
            </div>
          </button>
        </div>

        {!desktopMode && (
          <p className="mt-4 text-xs text-[#6B6B67]">
            Always keep your own copy. Do not upload private files or rely on
            uCeltic for storage.
          </p>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-md px-3 py-1.5 text-xs font-medium text-[#6B6B67] cursor-pointer hover:bg-[#F0EEE6] disabled:cursor-not-allowed disabled:opacity-60"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

export function UploadErrorModal({
  message,
  onClose,
}: {
  message: string;
  onClose: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="upload-error-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
    >
      <div className="w-full max-w-sm rounded-lg border border-[#D8D4C3] bg-white p-6 shadow-lg">
        <h2
          id="upload-error-title"
          className="text-base font-semibold text-[#52524F]"
        >
          Could not open file
        </h2>
        <p className="mt-2 text-sm text-[#52524F]">{message}</p>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-[#52524F] px-4 py-1.5 text-sm font-medium text-white cursor-pointer hover:bg-[#3f3f3c]"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
