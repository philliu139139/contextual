# Chrome Web Store Listing - zh-ext (working title)

> Last Updated: 2026-10-31
> The MV3 v5 local preview listing and P0 click-only alignment and scheduler/prefetch privacy disclosure are maintained in [v5/CHROMEWEBSTORE.md](v5/CHROMEWEBSTORE.md).
> Maintenance: v5 content test harnesses supply saved-word-state dependencies introduced by PR #4. Product behavior, permissions, and privacy disclosures are unchanged.

## Store Listing

**Extension Name**: zh-ext (working title) — PENDING final product name

**Short Description**: Look up Chinese words on web pages with context lookup and save them for spaced review.

**Detailed Description**:
Enhance your Chinese reading and language learning experience across the web. Get instant in-context dictionary definitions, save useful vocabulary and example sentences to your personal wordbook, and review them on a spaced repetition schedule. The wordbook, review history, and local dictionary operate entirely offline. Optional account synchronization allows you to back up and sync your wordbook across devices when connected to an authorized backend.

**Category**: Productivity

**Single Purpose**: Provides in-context Chinese dictionary lookup on web pages and enables users to save and review vocabulary.

**Primary Language**: English

## Graphics & Assets

| Asset | Dimensions | Status | Filename / Path |
|-------|-----------|--------|-----------------|
| Store Icon (128) | 128x128 PNG | Ready | public/assets/icon128.png |
| Store Icon (48) | 48x48 PNG | Ready | public/assets/icon48.png |
| Store Icon (16) | 16x16 PNG | Ready | public/assets/icon16.png |
| Screenshot 1 | 1280x800 or 640x400 | PENDING | Needs compliant store screenshot |
| Screenshot 2 | 1280x800 or 640x400 | PENDING | Needs compliant store screenshot |

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Used to save user preferences, settings, and local configuration via `chrome.storage`. (Note: The core wordbook and review history are stored locally in IndexedDB). |
| `sidePanel` | permissions | Used to display the Chinese wordbook, dictionary lookup panel, and review interface side-by-side with the active webpage. |
| `activeTab` | permissions | Granted temporarily upon direct user interaction (such as clicking the extension action icon) to inspect the current tab URL for site toggles and PDF reading. |
| `alarms` | permissions | Used to schedule periodic background checks for due vocabulary reviews and optional background synchronization tasks. |
| `notifications` | optional_permissions | Requested only when the user explicitly enables review reminders in settings. |
| `identity` | optional_permissions | Requested only when the user chooses to sign in using Google OAuth authentication. |
| `http://localhost:8787/*` | optional_host_permissions | Optional host permission for connecting to a local development sync backend during testing. |
| `http://127.0.0.1:8787/*` | optional_host_permissions | Optional host permission for connecting to a local development sync backend during testing. |
| `https://*/*` | optional_host_permissions | Optional host permission for accessing remote PDF files and optional sync API endpoints. Production API origin is PENDING. |
| `http://*/*` | optional_host_permissions | Optional host permission for accessing HTTP-based PDF sources and optional sync API endpoints. |

### Content Scripts Matches Justification

| Match Pattern | Script | Justification |
|----------------|--------|---------------|
| `["<all_urls>"]` | `content.js` | Enables generic Chinese word lookup and video subtitle lookup across arbitrary web pages visited by the user. The content script only runs when enabled for the site and does not upload full page content. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Local data (wordbook and review history) is stored entirely on-device in IndexedDB and local storage. Data transmission occurs only when optional account synchronization is explicitly configured and enabled by the user.

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | Yes (Optional) | Yes (Optional) | Account email for optional sync | No |
| Authentication info | Yes (Optional) | Yes (Optional) | Session token for optional sync | No |
| Web history | No | No | Not collected | No |
| User activity | No | No | Not collected | No |
| Website content | Limited (Optional) | Yes (Optional) | Saved word, example sentence, page title, and optional source URL | No |

- **Source URL Sync**: Defaults to `false` in settings. When disabled, source URLs are stripped before synchronization.
- **Telemetry & Analytics**: None. No tracking, analytics, or third-party telemetry scripts are included.

### Data Use Certification

- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Remote Code & Architecture

- **Remote Code**: None. All extension logic, UI pages, and dictionary data are bundled locally within the extension package.
- **PDF.js & WebAssembly**: PDF.js, worker scripts, CMaps, fonts, and WebAssembly modules are bundled locally. The Content Security Policy (`script-src 'self' 'wasm-unsafe-eval'`) supports the packaged PDF.js WebAssembly parser.

## Privacy Policy

**Privacy Policy URL**: PENDING (Must be published and linked prior to Chrome Web Store submission).

## Distribution

**Visibility**: Public

**Regions**: All regions

## Developer Info

**Publisher Name**: PENDING

**Contact Email**: PENDING

**Support URL / Email**: PENDING

**Homepage URL**: PENDING

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.0 | 2026-10-21 | Initial Manifest V3 implementation with local wordbook, side panel, PDF viewer, and optional sync support | Draft / PENDING Review |

## Review Notes

### Known Issues / Limitations & PENDING Items

- **Final Product Name**: Currently `zh-ext (working title)` — PENDING final branding.
- **Production Sync Backend & API Origin**: `BACKEND_URL` and production host permissions must be updated to the final API origin before store submission.
- **Google OAuth Client ID**: `GOOGLE_OAUTH_CLIENT_ID` is PENDING final store-assigned extension ID configuration.
- **Publisher & Support Contact**: PENDING valid developer contact information.
- **Store Screenshots**: Compliant store screenshots (1280x800 or 640x400) are PENDING.
- **Localization**: Non-English locale copies (`_locales/*`) are machine-generated drafts and PENDING human translation review.
