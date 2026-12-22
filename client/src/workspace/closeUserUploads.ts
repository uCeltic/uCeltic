import { useDocumentStore } from "../store/documentStore";
import { useSearchStore } from "../store/searchStore";

/**
 * Immediately close every open user-uploaded TEI column and clear its search
 * results so private uploads never linger on screen after sign-out or an
 * account switch (#227). Built-in corpus documents and local reading-only
 * files are left untouched.
 */
export function closeUserUploads(): void {
  const { openDocuments, removeDocument } = useDocumentStore.getState();
  const { clearDocumentResults } = useSearchStore.getState();
  for (const doc of openDocuments) {
    if (doc.format === "tei" && doc.content.is_user_upload) {
      clearDocumentResults(doc.id);
      removeDocument(doc.id);
    }
  }
}
