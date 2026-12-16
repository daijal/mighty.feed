# mighty_feed icons

- `app-icon-light.svg`: the app icon (Android launcher, Windows program).
- `app-icon-dark.svg`: the same on dark. Used for the Android launch screen and for the browser
  tab when the device is in dark mode.

`static/icon.svg` combines both for the browser tab (with less margin, so it reads at 16 px).
The Android versions are in `android-app/android/app/src/main/res/drawable/`
(`ic_launcher_foreground.xml`, `ic_splash.xml`); the Windows icon is `packaging/windows/mightyfeed.ico`.

The greater-than sign and underscore are outlines of Cascadia Mono Bold from Microsoft's
[Cascadia Code](https://github.com/microsoft/cascadia-code) (release v2407.24), which is under the
SIL Open Font License 1.1.
