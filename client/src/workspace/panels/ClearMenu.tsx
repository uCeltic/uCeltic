import { useEffect } from "react";
import {
  selectAnySearching,
  selectSearchResultsClearable,
  useSearchStore,
} from "../../store/searchStore";
import { useWorkspaceStore } from "../../store/workspaceStore";
import { useDismissableDropdown } from "./useDismissableDropdown";
import { secondaryBtn, toolbarLabelFirstToGo } from "./buttonStyles";
import { XIcon } from "./icons";

function MenuItem({
  label,
  disabled,
  onChoose,
}: {
  label: string;
  disabled: boolean;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onChoose}
      className="block w-full px-3 py-1.5 text-left text-sm text-gray-700 cursor-pointer hover:bg-[#F0EEE6]
        disabled:cursor-not-allowed disabled:text-gray-300 disabled:hover:bg-transparent"
    >
      {label}
    </button>
  );
}

/**
 * Clear: the toolbar's way back to a page with no marks on it (#214, CONTEXT.md
 * → Clear).
 *
 * One control with a choice inside it, not a ✕ on each feature: readers do not
 * sort the orange, blue and violet on the page by which feature painted them,
 * they want the page clean. Choosing an item is the confirmation — everything
 * it removes comes back by searching or following again — so it acts at once.
 *
 * Each item is offered only while it has something to remove, and the whole
 * menu waits while a Search Run settles: there is then no late result to
 * refill a column Clear has just emptied. Clear logs no Behavior Event.
 */
export default function ClearMenu() {
  const { open, setOpen, ref } = useDismissableDropdown<HTMLDivElement>();
  const anySearching = useSearchStore(selectAnySearching);
  const searchClearable = useSearchStore(selectSearchResultsClearable);
  const clearSearchResults = useSearchStore((s) => s.clearSearchResults);
  const selectedEntityId = useWorkspaceStore((s) => s.selectedEntityId);
  const stopFollowing = useWorkspaceStore((s) => s.stopFollowing);

  const following = selectedEntityId !== null;
  const anythingClearable = searchClearable || following;
  const disabled = anySearching || !anythingClearable;

  // A search that starts while the menu is open (a selection search, say)
  // takes the menu down with the trigger, rather than leaving items on screen
  // that the trigger says are unavailable.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled, setOpen]);

  const actThenClose = (clear: () => void) => () => {
    clear();
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Clear"
        title="Clear search results and tag highlights"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        className={secondaryBtn}
        onClick={() => setOpen((v) => !v)}
      >
        <XIcon />
        {/* Stage one: "Clear" names what the ✕ already says (ADR-0020). */}
        <span className={toolbarLabelFirstToGo}>Clear ▾</span>
      </button>
      {open && !disabled && (
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-1 w-48 rounded-md border border-gray-200 bg-white py-1 shadow-md"
        >
          {/* Three plain labels, one per kind of mark, and nothing more: the
              reader already knows what each one painted. */}
          <MenuItem
            label="Clear search results"
            disabled={!searchClearable}
            onChoose={actThenClose(clearSearchResults)}
          />
          <MenuItem
            label="Clear tags"
            disabled={!following}
            onChoose={actThenClose(stopFollowing)}
          />
          <MenuItem
            label="Clear both"
            disabled={!anythingClearable}
            onChoose={actThenClose(() => {
              clearSearchResults();
              stopFollowing();
            })}
          />
        </div>
      )}
    </div>
  );
}
