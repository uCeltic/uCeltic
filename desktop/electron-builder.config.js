/**
 * electron-builder configuration for uCeltic Desktop (#231).
 *
 * Free unsigned / ad-hoc distribution MVP:
 * - macOS Apple Silicon (arm64) .dmg
 * - Windows 64-bit (x64) NSIS .exe installer
 *
 * Paid Apple notarization and Windows Authenticode signing are out of scope for
 * MVP and can be enabled via CI secrets later without changing this structure.
 */
module.exports = {
  appId: "org.uceltic.desktop",
  productName: "uCeltic",
  asar: true,
  forceCodeSigning: false,
  directories: {
    output: "dist",
    buildResources: "assets",
  },
  files: [
    "src/**/*",
    "assets/icon.png",
    "package.json",
    "!test/**",
    "!scripts/**",
    "!build-resources/**",
  ],
  extraResources: [
    {
      from: "build-resources/python",
      to: "python",
    },
    {
      from: "build-resources/backend",
      to: "backend",
    },
    {
      from: "build-resources/client-dist",
      to: "client-dist",
    },
  ],
  mac: {
    category: "public.app-category.education",
    icon: "assets/icon.png",
    identity: "-",
    hardenedRuntime: false,
    gatekeeperAssess: false,
    target: [
      {
        target: "dmg",
        arch: ["arm64"],
      },
    ],
    artifactName: "uCeltic-${version}-mac-${arch}.${ext}",
  },
  dmg: {
    title: "uCeltic",
  },
  win: {
    icon: "assets/icon.png",
    target: [
      {
        target: "nsis",
        arch: ["x64"],
      },
    ],
    artifactName: "uCeltic-${version}-win-${arch}.${ext}",
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    uninstallDisplayName: "uCeltic",
  },
};
