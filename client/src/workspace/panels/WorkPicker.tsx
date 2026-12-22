import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import {
  deleteTEIDoc,
  fetchTEIDoc,
  listTEIDocs,
  UploadError,
  uploadTEIDoc,
} from "../../api/tei";
import { ALLOW_LOCAL_AUTO_PERSISTENCE } from "../../config/capabilities";
import { useAuthStore } from "../../store/authStore";
import { useRuntimeStore } from "../../store/runtimeStore";
import {
  freeColumnSlots,
  planTEIOpen,
  teiDocumentId,
  useDocumentStore,
} from "../../store/documentStore";
import { useSearchStore } from "../../store/searchStore";
import { useWorkspaceStore } from "../../store/workspaceStore";
import { groupCatalogueByWork, type WorkGroup } from "../../tei/workCatalog";
import type { TEICatalogEntry } from "../../types/tei";
import {
  ALLOWED_UPLOAD_ACCEPT,
  readLocalFileForReadingOnly,
  validateSelectedFile,
} from "../localFileLoader";
import { closeUserUploads } from "../closeUserUploads";
import UploadConsentModal, { UploadErrorModal } from "./UploadConsentModal";
import { useDismissableDropdown } from "./useDismissableDropdown";
import {
  dropdownTriggerIdle,
  dropdownTriggerOpen,
  toolbarLabelLastToGo,
} from "./buttonStyles";
import { LayersIcon } from "./icons";

/**
 * The Works opener: built-in corpus Works and their Versions, plus the My
 * Uploads section for opening or saving a researcher's own files (#152, #227).
 *
 * It is an **opener**, not a search scope: search runs over the columns that end
 * up on screen (ADR-0015). Choosing a Work narrows the Tag Filter to that
 * work's entries — a one-way link, work → entities, never back (#147).
 */

const actionBtn =
  "rounded border border-[#E5E2D6] px-2 py-1 text-xs font-medium text-[#52524F] cursor-pointer hover:bg-[#F0EEE6] disabled:cursor-not-allowed disabled:text-gray-300";

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export default function WorkPicker() {
  const { open, setOpen, ref } = useDismissableDropdown<HTMLDivElement>();
  const [catalogue, setCatalogue] = useState<TEICatalogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedAuthKey, setLoadedAuthKey] = useState<string | null>(null);
  // Which branch is showing its versions. Held here rather than in the store
  // because it is disclosure, not a choice about the corpus; the work *choice*
  // it carries with it does go to the store, for the Tag Filter to read.
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [ticked, setTicked] = useState<number[]>([]);

  // Upload flow state (#227)
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [blockedError, setBlockedError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const desktopMode = useRuntimeStore((s) => s.desktopMode);
  const authStatus = useAuthStore((s) => s.status);
  const authUser = useAuthStore((s) => s.user);
  const isAuthenticated = desktopMode || authStatus === "authenticated";
  const authKey = desktopMode
    ? "desktop"
    : isAuthenticated
      ? `user:${authUser?.id ?? "me"}`
      : "anon";
  const inRouter = useInRouterContext();

  const selectedWorkId = useWorkspaceStore((s) => s.selectedWorkId);
  const setSelectedWorkId = useWorkspaceStore((s) => s.setSelectedWorkId);
  const setStatusText = useWorkspaceStore((s) => s.setStatusText);
  const openDocuments = useDocumentStore((s) => s.openDocuments);
  const openManuscripts = useDocumentStore((s) => s.openManuscripts);
  const addDocument = useDocumentStore((s) => s.addDocument);
  const addTEIDocument = useDocumentStore((s) => s.addTEIDocument);
  const removeDocument = useDocumentStore((s) => s.removeDocument);
  const setActiveDocumentId = useDocumentStore((s) => s.setActiveDocumentId);
  const clearDocumentResults = useSearchStore((s) => s.clearDocumentResults);

  // Drop user-owned entries and close open user-uploaded columns immediately on
  // sign-out or account switch so private uploads never linger on screen (#227).
  const prevAuthKeyRef = useRef(authKey);
  useEffect(() => {
    const authChanged = prevAuthKeyRef.current !== authKey;
    prevAuthKeyRef.current = authKey;
    if (!isAuthenticated || authChanged) {
      setCatalogue((prev) => prev.filter((e) => !e.is_user_upload));
      closeUserUploads();
    }
  }, [authKey, isAuthenticated]);

  const builtInEntries = catalogue.filter((e) => !e.is_user_upload);
  const userUploads = catalogue.filter((e) => e.is_user_upload);
  const groups = groupCatalogueByWork(builtInEntries);
  const label =
    groups.find((g) => g.work?.id === selectedWorkId)?.label ?? "Works";

  // Slots a tick would have to spend. A document that is already open costs
  // nothing — re-opening it re-focuses its column — so it never blocks a tick.
  // Open Manuscripts take slots too: one cap for every Column (ADR-0025).
  const freeSlots = freeColumnSlots({ openDocuments, openManuscripts });
  const isOpen = (id: number) =>
    openDocuments.some((doc) => doc.id === teiDocumentId(id));
  const spend = ticked.filter((id) => !isOpen(id)).length;

  async function refreshCatalogue() {
    setLoading(true);
    try {
      const next = await listTEIDocs();
      setCatalogue(next);
      setLoadedAuthKey(authKey);
    } catch {
      setStatusText("Could not load documents — please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleToggleMenu() {
    const opening = !open;
    setOpen(opening);
    // Lazy fetch on first open or after sign-in/sign-out changes.
    if (opening && loadedAuthKey !== authKey && !loading) {
      await refreshCatalogue();
    }
  }

  function handleExpand(group: WorkGroup) {
    const collapsing = expandedKey === group.key;
    setExpandedKey(collapsing ? null : group.key);
    setTicked([]);
    // The unassigned branch is not a work, so opening it chooses no work — the
    // Tag Filter has nothing to narrow to and goes back to every open column.
    setSelectedWorkId(collapsing ? null : (group.work?.id ?? null));
  }

  function toggleTick(id: number) {
    setTicked((current) =>
      current.includes(id)
        ? current.filter((t) => t !== id)
        : [...current, id],
    );
  }

  /**
   * Open the given documents, up to what the workspace has room for, and say
   * what happened.
   */
  async function openDocs(ids: number[]) {
    const plan = planTEIOpen({ openDocuments, openManuscripts }, ids);
    const needingColumn = plan.toOpen.length + plan.skipped.length;

    if (plan.toOpen.length === 0 && plan.skipped.length > 0) {
      setStatusText(
        `No room for ${plural(plan.skipped.length, "document")} — close a column first.`,
      );
      return;
    }
    try {
      for (const id of plan.toOpen) {
        addTEIDocument(await fetchTEIDoc(id));
      }
    } catch {
      setStatusText("Could not open every document — please try again.");
      return;
    }
    const refocused = plan.alreadyOpen.at(-1);
    if (refocused !== undefined) setActiveDocumentId(teiDocumentId(refocused));

    setStatusText(
      plan.skipped.length === 0
        ? plan.toOpen.length === 0
          ? "Already open."
          : `Opened ${plural(plan.toOpen.length, "document")}.`
        : `Opened ${plan.toOpen.length} of ${needingColumn} — close a column to open more.`,
    );
    setOpen(false);
    setTicked([]);
  }

  async function uploadAndOpen(file: File) {
    setUploading(true);
    setConsentError(null);
    try {
      const uploaded = await uploadTEIDoc(file);
      const entry: TEICatalogEntry = {
        id: uploaded.id,
        title: uploaded.title,
        language: uploaded.language,
        work: uploaded.work,
        is_user_upload: true,
        created_at: uploaded.created_at,
      };
      setCatalogue((prev) => [entry, ...prev.filter((d) => d.id !== entry.id)]);

      if (freeColumnSlots(useDocumentStore.getState()) > 0) {
        addTEIDocument(uploaded);
        setStatusText("Opened 1 document.");
      } else {
        setStatusText("Saved to My Uploads — close a column to open it.");
      }
      setPendingFile(null);
      setOpen(false);
    } catch (err) {
      const message =
        err instanceof UploadError
          ? err.message
          : "Could not upload this file. Please try again.";
      setConsentError(message);
    } finally {
      setUploading(false);
    }
  }

  async function handleReadOnly() {
    if (!pendingFile) return;
    const file = pendingFile;
    setUploading(true);
    setConsentError(null);
    try {
      const local = await readLocalFileForReadingOnly(file);
      if (freeColumnSlots(useDocumentStore.getState()) <= 0) {
        setStatusText("No room for 1 document — close a column first.");
        setPendingFile(null);
        return;
      }
      addDocument(local.title, local.content, {
        hasSkippedImages: local.hasSkippedImages,
      });
      setStatusText("Opened 1 document.");
      setPendingFile(null);
      setOpen(false);
    } catch (err) {
      setPendingFile(null);
      setBlockedError(
        err instanceof Error ? err.message : "Could not open this file.",
      );
    } finally {
      setUploading(false);
    }
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const validationError = validateSelectedFile(file);
    if (validationError) {
      setOpen(false);
      setBlockedError(validationError);
      return;
    }

    setOpen(false);
    setConsentError(null);
    if (ALLOW_LOCAL_AUTO_PERSISTENCE) {
      await uploadAndOpen(file);
      return;
    }
    setPendingFile(file);
  }

  async function handleDeleteUpload(entry: TEICatalogEntry) {
    setDeletingId(entry.id);
    try {
      await deleteTEIDoc(entry.id);
      setCatalogue((prev) => prev.filter((d) => d.id !== entry.id));
      const columnId = teiDocumentId(entry.id);
      if (useDocumentStore.getState().openDocuments.some((d) => d.id === columnId)) {
        clearDocumentResults(columnId);
        removeDocument(columnId);
      }
      setStatusText(`Deleted "${entry.title}".`);
    } catch {
      setStatusText("Could not delete this upload — please try again.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div ref={ref} className="relative">
      <input
        ref={fileInputRef}
        type="file"
        accept={ALLOWED_UPLOAD_ACCEPT}
        className="hidden"
        onChange={handleFileChange}
      />

      <button
        type="button"
        className={open ? dropdownTriggerOpen : dropdownTriggerIdle}
        onClick={handleToggleMenu}
        aria-expanded={open}
        aria-label={label}
        title={label}
        data-tour="open-works"
      >
        <LayersIcon />
        {/* Names the work being read, which the layers icon cannot; it collapses
            with the Tag Filter's label, one stage later than the rest (#174). */}
        <span className={toolbarLabelLastToGo}>{label} ▾</span>
      </button>

      {open && (
        <div
          // The tour's card keeps clear of an open panel, not just of the
          // button it rings (tourCardPlacement.ts), and its first step waits
          // for this panel to exist (#178).
          data-tour-panel=""
          data-tour="works-panel"
          className="absolute left-0 top-full z-50 mt-1 max-h-96 w-80 overflow-auto rounded-md border border-gray-200 bg-white py-1 shadow-md"
        >
          {loading ? (
            <p className="px-3 py-1.5 text-sm text-gray-400">Loading…</p>
          ) : groups.length === 0 ? (
            <p className="px-3 py-1.5 text-sm text-gray-400">
              No documents found.
            </p>
          ) : (
            groups.map((group) => (
              <WorkBranch
                key={group.key}
                group={group}
                expanded={expandedKey === group.key}
                onExpand={() => handleExpand(group)}
                ticked={ticked}
                onTick={toggleTick}
                isOpen={isOpen}
                // A version that cannot fit cannot be ticked: the refusal
                // belongs where the choice is made, not in a message afterwards.
                canTick={(id) => isOpen(id) || spend < freeSlots}
                onOpenSelected={() => openDocs(ticked)}
                onOpenAll={() => openDocs(group.documents.map((d) => d.id))}
              />
            ))
          )}

          {/* My Uploads section (#227) */}
          <div className="mt-1 border-t border-gray-200 pt-1">
            <div className="flex items-center justify-between gap-2 px-3 py-1.5">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#6B6B67]">
                My Uploads
              </span>
              <button
                type="button"
                className={actionBtn}
                onClick={() => fileInputRef.current?.click()}
              >
                + Upload File
              </button>
            </div>

            {isAuthenticated ? (
              userUploads.length === 0 ? (
                <p className="px-3 pb-2 text-xs text-gray-400">
                  No saved uploads yet.
                </p>
              ) : (
                <div className="pb-1">
                  {userUploads.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-2 px-3 py-1 text-sm text-gray-700 hover:bg-[#F0EEE6]"
                    >
                      <button
                        type="button"
                        onClick={() => openDocs([entry.id])}
                        className="min-w-0 flex-1 truncate text-left cursor-pointer"
                        title={entry.title}
                      >
                        {entry.title}
                      </button>
                      {isOpen(entry.id) && (
                        <span className="shrink-0 text-xs text-gray-400">
                          open
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label={`Delete ${entry.title}`}
                        title={`Delete ${entry.title}`}
                        disabled={deletingId === entry.id}
                        onClick={() => handleDeleteUpload(entry)}
                        className="shrink-0 rounded px-1.5 py-0.5 text-xs text-gray-400 cursor-pointer hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )
            ) : (
              <p className="px-3 pb-2 text-xs text-[#6B6B67]">
                Open files locally to read, or{" "}
                {inRouter ? (
                  <Link
                    to="/account/login"
                    className="font-medium text-[#52524F] underline hover:text-[#3f3f3c]"
                  >
                    sign in
                  </Link>
                ) : (
                  <a
                    href="/account/login"
                    className="font-medium text-[#52524F] underline hover:text-[#3f3f3c]"
                  >
                    sign in
                  </a>
                )}{" "}
                to save and search.
              </p>
            )}
          </div>
        </div>
      )}

      {pendingFile && (
        <UploadConsentModal
          file={pendingFile}
          isAuthenticated={isAuthenticated}
          desktopMode={desktopMode}
          busy={uploading}
          error={consentError}
          onEnableSearch={() => uploadAndOpen(pendingFile)}
          onReadOnly={handleReadOnly}
          onCancel={() => {
            setPendingFile(null);
            setConsentError(null);
          }}
        />
      )}

      {blockedError && (
        <UploadErrorModal
          message={blockedError}
          onClose={() => setBlockedError(null)}
        />
      )}
    </div>
  );
}

function WorkBranch({
  group,
  expanded,
  onExpand,
  ticked,
  onTick,
  isOpen,
  canTick,
  onOpenSelected,
  onOpenAll,
}: {
  group: WorkGroup;
  expanded: boolean;
  onExpand: () => void;
  ticked: number[];
  onTick: (id: number) => void;
  isOpen: (id: number) => boolean;
  canTick: (id: number) => boolean;
  onOpenSelected: () => void;
  onOpenAll: () => void;
}) {
  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onExpand}
        // The tour rings the rows and waits for any one of them to expand —
        // which work is the reader's business, and the corpus's (#178).
        data-tour="work-branch"
        className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-sm font-medium text-[#52524F] cursor-pointer hover:bg-[#F0EEE6]"
      >
        <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
        <span className="min-w-0 flex-1 truncate">{group.label}</span>
        <span className="shrink-0 font-mono text-xs tabular-nums text-gray-400">
          {group.documents.length}
        </span>
      </button>

      {expanded && (
        // The tour's "tick two versions" step counts the ticks inside here, so
        // the list is one element rather than a run of siblings (#178).
        <div data-tour="version-list">
          {group.documents.map((entry) => (
            <label
              key={entry.id}
              // `items-start` + wrapping, not truncation: a title carries what
              // tells two witnesses of one work apart — "Laud Misc. 610 —
              // Acallam na Senórach, ll. 2400–3106" — and the line range is at
              // the end, exactly where a single truncated line would cut.
              className="flex cursor-pointer items-start gap-2 py-1.5 pl-6 pr-3 text-sm text-gray-600 hover:bg-[#F0EEE6]"
            >
              <input
                type="checkbox"
                aria-label={entry.title}
                checked={ticked.includes(entry.id)}
                disabled={!canTick(entry.id) && !ticked.includes(entry.id)}
                onChange={() => onTick(entry.id)}
                className="mt-0.5 accent-[#52524F] disabled:cursor-not-allowed"
              />
              <span className="min-w-0 flex-1">{entry.title}</span>
              {isOpen(entry.id) && (
                <span className="mt-0.5 shrink-0 text-xs text-gray-400">
                  open
                </span>
              )}
            </label>
          ))}
          <div className="mt-1 flex gap-2 border-t border-gray-100 px-3 py-2">
            <button
              type="button"
              className={actionBtn}
              disabled={ticked.length === 0}
              onClick={onOpenSelected}
              data-tour="open-selected"
            >
              Open selected
            </button>
            <button type="button" className={actionBtn} onClick={onOpenAll}>
              Open all
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
