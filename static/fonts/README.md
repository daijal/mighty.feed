# Fonts

Bundled so the app works offline and loads nothing from font services.

| File | Font | Source | Licence |
| --- | --- | --- | --- |
| `CourierPrime-Regular.woff2`, `CourierPrime-Bold.woff2` | Courier Prime 400 and 700 | [google/fonts `ofl/courierprime`](https://github.com/google/fonts/tree/main/ofl/courierprime), TTF converted to WOFF2 with fontTools (no glyph changes, no subsetting) | SIL OFL 1.1, `CourierPrime-OFL.txt` |
| `SourceSans3-Regular.woff2` | Source Sans 3 400 | [adobe-fonts/source-sans](https://github.com/adobe-fonts/source-sans), `release` branch, `WOFF2/TTF/SourceSans3-Regular.ttf.woff2`, unchanged | SIL OFL 1.1 with Reserved Font Name "Source", `SourceSans3-LICENSE.md` |

Used for: page headings (Courier Prime Bold), the sentence under them (Source Sans 3),
dates, timestamps, reading times, the search placeholder and the print footer (Courier Prime).
Everything else keeps the system fonts in `style.css`.
