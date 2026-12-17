# mighty_feed icons

- `app-icon.svg`: the app icon (Android launcher, Windows program, browser tab). Two chevrons and a
  dot on lilac, with a white offset shadow.

`static/icon.svg` is the same icon, simplified for the browser tab.
The Android versions are in `android-app/android/app/src/main/res/drawable/`
(`ic_launcher_foreground.xml`, `ic_launcher_monochrome.xml` for themed icons, `ic_splash.xml` for
the launch screen); the background colour is in `values/ic_launcher_background.xml`.
The Windows icon is `packaging/windows/mightyfeed.ico`, made from `app-icon.svg`.
