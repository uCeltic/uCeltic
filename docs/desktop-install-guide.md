# Installing uCeltic Desktop

uCeltic Desktop is a self-contained offline application for reading medieval Irish texts and running fuzzy passage searches on your own computer. You do **not** need Python, a terminal, or an online account to use it.

## Download the Latest Installer

Go to the [uCeltic GitHub Releases page](https://github.com/uCeltic/uCeltic/releases), open the latest **uCeltic Desktop** release, and expand **Assets** to download the installer for your computer:

- **macOS (Apple Silicon — M1, M2, M3, M4):** `uCeltic-*-mac-arm64.dmg`
- **Windows (64-bit / x64):** `uCeltic-*-win-x64.exe`
- **Optional checksums:** `SHA256SUMS.txt` (SHA-256 checksums for verifying downloaded installers)

Because uCeltic Desktop is distributed free of charge without paid commercial code-signing certificates, your operating system will show a one-time security prompt the first time you open it. The steps below explain how to allow it safely.

---

## macOS (Apple Silicon — M1, M2, M3, M4)

1. Download the `.dmg` file (`uCeltic-*-mac-arm64.dmg`) from the [GitHub Releases page](https://github.com/uCeltic/uCeltic/releases) and double-click it to open the disk image.
2. Drag the **uCeltic** icon into your **Applications** folder, then eject the disk image.
3. **First launch only (2-step macOS security check):**
   - Open **Applications** and double-click **uCeltic**. macOS will display a notice that the app could not be verified. Click **Done** (or **OK**).
   - Open **System Settings → Privacy & Security**, scroll down to the **Security** section, and click **Open Anyway** next to the message about **uCeltic**. Confirm with your Mac password or Touch ID, then click **Open**.
4. From now on, uCeltic opens normally whenever you double-click it.

> **First startup note:** A brief *"Starting uCeltic..."* window appears while uCeltic prepares its local text library. The very first launch takes a few extra seconds; later launches are much faster.

---

## Windows (64-bit / x64)

1. Download the `.exe` installer (`uCeltic-*-win-x64.exe`) from the [GitHub Releases page](https://github.com/uCeltic/uCeltic/releases) and double-click it.
2. **First install only (Windows SmartScreen prompt):**
   - If Windows displays **"Windows protected your PC"**, click **More info**.
   - Click **Run anyway** to start the installer.
3. Follow the on-screen installer steps. By default, uCeltic installs for your user account (no administrator password required) and adds a Start Menu and Desktop shortcut.
4. Double-click **uCeltic** to open the workspace.

---

## What Works Offline vs. Online

- **Works 100% offline (no internet needed):**
  - Reading all built-in TEI texts side by side
  - Fuzzy passage search and in-text result highlighting
  - Following named people and places with the Tag Filter
  - Opening and uploading your own local texts
  - Local Search History and exporting results to Word (`.docx`)
- **Requires an internet connection:**
  - Viewing high-resolution **Manuscript** page images (these images are streamed from external library IIIF servers). If you are offline, the Manuscript column displays a friendly offline message and all text reading and search features continue working normally.

---

## Your Local Data & Upgrading

Your search history and uploaded texts are stored in your personal application data folder—separate from the app itself—so upgrading to a newer version of uCeltic preserves your work automatically:

- **macOS:** `~/Library/Application Support/uCeltic`
- **Windows:** `%APPDATA%\uCeltic`

If uCeltic ever has trouble starting, click **Open Log File** on the startup screen and share the `backend.log` file with the project team.

---

## For Maintainers: Publishing a New Desktop Release

GitHub Actions automatically builds, smoke-tests, and publishes a GitHub Release whenever a `desktop-v*` tag is pushed to the repository:

1. If you are bumping the installer version, update `"version"` in `desktop/package.json` and merge the change to `main` first.
2. Create and push a matching `desktop-v*` tag from `main`:

```bash
git tag desktop-v0.1.0
git push origin desktop-v0.1.0
```

The **Desktop Release** workflow builds and smoke-tests both the macOS Apple Silicon (`.dmg`) and Windows 64-bit (`.exe`) installers, generates `SHA256SUMS.txt`, and publishes (or updates, on workflow re-run) the release on [GitHub Releases](https://github.com/uCeltic/uCeltic/releases). Pull requests and manual `workflow_dispatch` runs only upload GitHub Actions artifacts and do not create a public release.
