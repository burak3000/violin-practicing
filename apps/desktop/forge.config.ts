import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    // macOS requires an Info.plist usage-description string before it will
    // even show the mic-permission prompt to the user -- without this key,
    // getUserMedia() fails silently (the OS denies it before the app ever
    // gets a say). Phase 3 (see apps/desktop/CLAUDE.md) is the first phase
    // to need microphone/line-in access. `extendInfo` is a no-op on
    // non-macOS targets, so it's safe to set unconditionally here.
    extendInfo: {
      NSMicrophoneUsageDescription:
        'Violin Practice uses microphone/line-in input to detect the pitch you are playing for real-time tuning feedback.',
    },
  },
  hooks: {
    // macOS only. Packager's default ad-hoc signature leaves the Info.plist unbound and
    // names the code `com.github.Electron` (not the app's own bundle id). With that, macOS
    // never shows the "allow microphone" prompt for the app (no dialog, no input), even though
    // NSMicrophoneUsageDescription is set above. Re-signing ad-hoc (no certificate needed)
    // with the bundle id binds the Info.plist, so the prompt appears. Not a real
    // signature/notarization: Gatekeeper behaviour for downloaded copies is unchanged.
    postPackage: async (_forgeConfig, options) => {
      if (options.platform !== 'darwin') return;
      for (const outputPath of options.outputPaths) {
        const app = join(outputPath, 'Violin Practice.app');
        execFileSync(
          'codesign',
          ['--force', '--deep', '--sign', '-', '--identifier', 'com.electron.violin-practice', app],
          { stdio: 'inherit' },
        );
      }
    },
  },
  rebuildConfig: {},
  makers: [
    // `name` is the Squirrel/NuGet package id. It defaults to package.json's
    // "name" -- `@violin/desktop` here, and NuGet ids can't contain `@` or
    // `/` -- so it has to be set explicitly or the Windows build fails.
    // `setupExe` is the installer's filename (the release workflow's
    // install notes refer to it by this exact name).
    new MakerSquirrel({ name: 'violin_practice', setupExe: 'ViolinPractice-Setup.exe' }),
    // win32 too: a portable, no-install alternative to the Squirrel installer.
    new MakerZIP({}, ['darwin', 'win32']),
    new MakerRpm({}),
    new MakerDeb({}),
  ],
  plugins: [
    new VitePlugin({
      // `build` can specify multiple entry builds, which can be Main process, Preload scripts, Worker process, etc.
      // If you are familiar with Vite configuration, it will look really familiar.
      build: [
        {
          // `entry` is just an alias for `build.lib.entry` in the corresponding file of `config`.
          entry: 'src/main.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'src/preload.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
      ],
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
