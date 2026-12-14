# Cerolingo

![Version](https://img.shields.io/github/v/release/ancym0n/Cerolingo?color=6877ff&label=Version&labelColor=e7ecff&style=flat)
[![License](https://img.shields.io/badge/License-GPLv3-5fc18c?labelColor=e7ecff&style=flat)](LICENSE)
[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Download-4285F4?logo=google-chrome&logoColor=white)](https://chromewebstore.google.com/detail/cerolingo/apgkphplddmjkoogmoijendkdjaaeiii)
[![Firefox Add-ons](https://img.shields.io/badge/Firefox_Add--ons-Download-4285F4?logo=firefox-browser&logoColor=white)](https://addons.mozilla.org/firefox/addon/cerolingo/)
[![Website](https://img.shields.io/badge/Website-ancymon.dev-6877ff?labelColor=e7ecff&logo=globe&logoColor=white)](https://ancymon.dev/Cerolingo/)

Free, open-source browser extension for automating Duolingo lessons, stories, Duo Radio, and XP directly in your browser. Zero paywalls, zero tracking.

![Banner](assets/banner.png)

## Preview

[![Cerolingo Demo](assets/demo-preview.webp)](https://ancymon.dev/Cerolingo/#demo)

*[Watch the full 1080p60 demo with sound on ancymon.dev/Cerolingo →](https://ancymon.dev/Cerolingo/#demo)*

## Features

- **Auto Solver**: Completes path lessons, stories, Duo Radio, and practice sessions (word banks, typing, match pairs, listening, and speaking skips).
- **Blue Animations**: Precision cursor, multiplying mini-cursor echoes, target selection highlights, match links, typing keycaps, and mic skips (toggleable in Settings).
- **Auto-Path & Lesson Loop**: Advances through your learning path or repeats a saved story lesson with loop protection.
- **XP Farming**: Grants story XP directly from the in-page menu with a live Total XP counter.
- **Legendary Bypass & Audio Blocking**: Adds a legendary shortcut to level popovers and skips spoken audio delays.
- **In-Page Mod Menu**: Draggable, minimizable overlay on desktop browsers and Firefox for Android (`duolingo.com` and `duolingo.cn`).

## Usage

1. Install from the [Chrome Web Store](https://chromewebstore.google.com/detail/cerolingo/apgkphplddmjkoogmoijendkdjaaeiii) or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/cerolingo/).
2. Open [duolingo.com](https://www.duolingo.com). The Mod Menu appears in the bottom-right corner (drag to move, click the top bar to minimize).
3. Complete one story lesson first before using **Lesson loop** or **XP Farming** so the story ID and URL are saved locally.
4. Use **Settings** in the menu to toggle individual modules.

## Translations

All UI strings live in [`_locales/en/messages.json`](_locales/en/messages.json). To add a new language, copy that file to `_locales/<lang>/messages.json` and translate the `"message"` fields.

## CerolingoBM

Need bulk Duolingo accounts, multi-account XP farming, or headless desktop automation? Check out [CerolingoBM](https://ancymon.dev/CerolingoBM/) ([GitHub](https://github.com/ancym0n/CerolingoBM)) for Windows and Linux.

## License & Privacy

Licensed under [GPLv3](LICENSE). Runs locally in your browser with only the `storage` permission ([Privacy Policy](https://ancymon.dev/Cerolingo/privacy)). Not affiliated with Duolingo.
