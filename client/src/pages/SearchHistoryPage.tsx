import { Link } from "react-router-dom";
import SearchHistorySection from "./account/SearchHistorySection";

/**
 * Standalone Search History page for desktop mode (#230).
 *
 * Keeps Search History and `.docx` export one click away without exposing
 * web-only email, display name, password, or sign-out controls.
 */
export default function SearchHistoryPage() {
  return (
    <div className="min-h-screen bg-[#F0EEE6] text-[#3F3F3C]">
      <header className="border-b border-[#E8E4D8] bg-[#FAF9F3]">
        <div className="mx-auto flex max-w-2xl items-center justify-between px-6 py-3.5">
          <Link
            to="/workspace"
            className="text-xl tracking-wide text-[#52524F] hover:text-[#3F3F3C]"
            style={{ fontFamily: "'Uncial Antiqua', serif" }}
          >
            uCeltic
          </Link>
          <Link
            to="/workspace"
            className="rounded-md border border-[#D8D4C3] bg-white px-3 py-1.5 text-sm font-medium text-[#52524F] hover:bg-[#F0EEE6] transition-colors"
          >
            ← Back to workspace
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-10">
        <div className="rounded-lg border border-[#D8D4C3] bg-white p-6 shadow-sm">
          <SearchHistorySection headingLevel="h1" />
        </div>
      </main>
    </div>
  );
}
