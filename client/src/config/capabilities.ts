/**
 * Runtime capability flags separating Web defaults from future Electron local
 * desktop builds (#227, #229).
 *
 * On Web this stays `false`: persisting user uploads always requires sign-in
 * and explicit user consent in the upload modal.
 */
export const ALLOW_LOCAL_AUTO_PERSISTENCE =
  import.meta.env.VITE_ALLOW_LOCAL_AUTO_PERSISTENCE === "true";
