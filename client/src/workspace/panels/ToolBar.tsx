import { Link } from "react-router-dom";
import {
  useDocumentStore,
  getSearchableDocuments,
} from "../../store/documentStore";
import { useRuntimeStore } from "../../store/runtimeStore";
import AdvancedSearchPopover from "./AdvancedSearchPopover";
import TagFilterButton from "./TagFilterButton";
import ClearMenu from "./ClearMenu";
import WorkPicker from "./WorkPicker";
import ManuscriptPicker from "./ManuscriptPicker";
import HamburgerMenu from "./HamburgerMenu";
import {
  secondaryBtn,
  toggleOnBtn,
  toolbarLabelFirstToGo,
  toolbarLabelLastToGo,
} from "./buttonStyles";
import { HistoryIcon, SearchIcon, SpinnerIcon } from "./icons";
import { selectAnySearching, useSearchStore } from "../../store/searchStore";
import { useTourStore } from "../../store/tourStore";

export default function ToolBar() {
  const openDocuments = useDocumentStore((state) => state.openDocuments);
  // One typed search is one search run across every column it covers, not a
  // loop of unrelated per-column searches (#186).
  const startSearchRun = useSearchStore((s) => s.startSearchRun);
  // disable Search while ANY column is still in flight (replaces the old global flag)
  const anySearching = useSearchStore(selectAnySearching);
  const setQuery = useSearchStore((s) => s.setQuery);
  const query = useSearchStore((s) => s.query);
  const markQuerySource = useSearchStore((s) => s.markQuerySource);
  const visibleDocumentIds = useDocumentStore((s) => s.visibleDocumentIds);
  const startTour = useTourStore((s) => s.start);
  const desktopMode = useRuntimeStore((s) => s.desktopMode);

  return (
    <header className="relative z-10 flex items-center justify-between gap-4 border-b border-[#D8D4C3] bg-[#E8E3CE] px-4 py-1 shadow-[0_1px_3px_rgba(82,82,79,0.08)]">
      <TagFilterButton />
      {/* Works → their versions, plus My Uploads for user files (#152, #227) */}
      <WorkPicker />

      {/* Search input and buttons */}
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        <input
          type="text"
          placeholder="Search documents..."
          className="w-full min-w-0 max-w-lg rounded-md border border-gray-300 bg-white px-3 py-2 text-sm
  text-gray-900 outline-none ring-0 placeholder:text-gray-400 focus:border-[#52524F] focus:ring-2
  focus:ring-[#52524F]/20 transition-all"
          // Controlled, so Clear's "Clear search results" can empty it (#214).
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {/* advanced search parameters popover */}
        <AdvancedSearchPopover />

        <button
          type="button"
          aria-label="Search"
          title="Search"
          className={toggleOnBtn}
          disabled={anySearching}
          aria-busy={anySearching}
          onClick={() => {
            // Nothing typed, nothing searched: a blank query is no search run at
            // all, so returning here changes no search behaviour — it
            // just stops a click that searches nothing from clearing the mark
            // below, which would strip the on-screen results of their provenance.
            if (!query.trim()) return;
            // A typed query came from the search bar, not from text on screen, so
            // any mark an earlier selection search left behind now points at text
            // that has nothing to do with these results.
            markQuerySource(null);
            startSearchRun(
              getSearchableDocuments({ openDocuments, visibleDocumentIds }).map(
                (doc) => ({ docId: doc.content.id, clientDocId: doc.id }),
              ),
            );
          }}
        >
          {/* The busy state lives in the icon, not the label: below `lg` the label
              is gone and a search in flight would otherwise look like an idle bar
              (#174). The word stays "Search" throughout, so the button keeps its
              width while the search runs. */}
          {anySearching ? <SpinnerIcon /> : <SearchIcon />}
          <span className={toolbarLabelLastToGo}>Search</span>
        </button>
        {/* Takes back off the page what Search (and the Tag Filter) put on it */}
        <ClearMenu />
      </div>
      {/* Manuscripts opener stays top-level; low-frequency controls live in the menu (#123) */}
      <div className="flex items-center gap-2">
        <ManuscriptPicker />

        {desktopMode && (
          <Link
            to="/history"
            aria-label="Search History"
            title="Search History"
            className={secondaryBtn}
          >
            <HistoryIcon />
            <span className={toolbarLabelFirstToGo}>History</span>
          </Link>
        )}

        {/* Re-opens the onboarding tour on demand; icon-only, so it stays compact
            at every breakpoint (#125). */}
        <button
          type="button"
          onClick={startTour}
          aria-label="Help"
          title="Help"
          className={secondaryBtn}
        >
          ?
        </button>

        <HamburgerMenu />
      </div>
    </header>
  );
}
