import { useEffect, useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { useAuthStore } from "../../store/authStore";
import { useRuntimeStore } from "../../store/runtimeStore";
import { AuthError, changePassword } from "../../api/auth";
import { fetchProfile, updateDisplayName, ProfileError } from "../../api/profile";
import AccountShell, { Field, FormError, labelClass, primaryBtn } from "./AccountShell";
import SearchHistorySection from "./SearchHistorySection";

function localPart(email: string): string {
  return email.split("@")[0];
}

export default function ProfilePage() {
  const desktopMode = useRuntimeStore((s) => s.desktopMode);
  const status = useAuthStore((s) => s.status);
  const authUser = useAuthStore((s) => s.user);

  const [displayName, setDisplayName] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);
  const [savingName, setSavingName] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSaved, setPasswordSaved] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  useEffect(() => {
    if (desktopMode || status !== "authenticated") return;
    fetchProfile().then((profile) => {
      setDisplayName(profile.display_name);
      setLoaded(true);
    });
  }, [desktopMode, status]);

  // Desktop mode hides account/password/email settings and routes straight to Search History (#230).
  if (desktopMode) return <Navigate to="/history" replace />;

  // Signed-in only (#66) — the profile page has nothing to show an anonymous visitor.
  if (status === "anonymous") return <Navigate to="/account/login" replace />;
  if (status === "unknown" || (status === "authenticated" && !loaded)) return null;

  async function handleSaveName(event: FormEvent) {
    event.preventDefault();
    setNameError(null);
    setNameSaved(false);
    setSavingName(true);
    try {
      const profile = await updateDisplayName(displayName);
      setDisplayName(profile.display_name);
      setNameSaved(true);
    } catch (caught) {
      setNameError(caught instanceof ProfileError ? caught.message : "Could not save. Please try again.");
    } finally {
      setSavingName(false);
    }
  }

  async function handleChangePassword(event: FormEvent) {
    event.preventDefault();
    setPasswordError(null);
    setPasswordSaved(false);
    setChangingPassword(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setPasswordSaved(true);
    } catch (caught) {
      setPasswordError(
        caught instanceof AuthError ? caught.message : "Could not change your password. Please try again.",
      );
    } finally {
      setChangingPassword(false);
    }
  }

  return (
    // The visitor is already signed in here, so "Continue as a Visitor" is meaningless.
    // `wide`: the search history below carries matched passages, which the /account
    // forms' narrow card cannot hold at a readable line length.
    <AccountShell title="Your profile" hideAccountLink wide>
      <section className="mb-6">
        <span className={labelClass}>Email</span>
        <p className="mt-1 text-sm text-[#52524F]">{authUser?.email}</p>
      </section>

      <section className="mb-6">
        <FormError message={nameError} />
        <form onSubmit={handleSaveName} noValidate>
          <Field
            id="display-name"
            label="Display name"
            spacing="mb-3"
            type="text"
            maxLength={150}
            placeholder={authUser ? localPart(authUser.email) : ""}
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setNameSaved(false);
            }}
          />
          <button type="submit" className={primaryBtn} disabled={savingName}>
            {savingName ? "Saving…" : "Save"}
          </button>
          {nameSaved && (
            <p role="status" className="mt-2 text-sm text-[#6B6B67]">
              Saved.
            </p>
          )}
        </form>
      </section>

      <section>
        <h2 className="text-sm font-semibold text-[#52524F]">Change password</h2>
        <FormError message={passwordError} />
        <form onSubmit={handleChangePassword} noValidate>
          <Field
            id="current-password"
            label="Current password"
            spacing="mb-3"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
          <Field
            id="new-password"
            label="New password"
            spacing="mb-3"
            type="password"
            autoComplete="new-password"
            required
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
          <button type="submit" className={primaryBtn} disabled={changingPassword}>
            {changingPassword ? "Changing…" : "Change password"}
          </button>
          {passwordSaved && (
            <p role="status" className="mt-2 text-sm text-[#6B6B67]">
              Password changed.
            </p>
          )}
        </form>
      </section>

      <hr className="my-6 border-[#E8E4D8]" />

      <SearchHistorySection />
    </AccountShell>
  );
}
