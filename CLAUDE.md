<!-- version: 1.3.0 -->
# Claude Rules

These rules apply to every file and every change made in this project.

---

## 1. Version Numbers

Every file must include a version number at the top, on the very first line (or as close as the file format allows):

- **HTML/CSS/JS:** `<!-- version: 1.0.0 -->`
- **Python:** `# version: 1.0.0`

The version must be incremented on **every change**, including minor ones. Use semantic versioning (MAJOR.MINOR.PATCH):
- PATCH: small/minor change
- MINOR: new feature or meaningful update
- MAJOR: breaking change or significant redesign

When you are done making edits to files, give me a summary of the files that where changes. (no details required)

---

## 2. Runtime

The application runs on **Google Cloud Run (Functions)**. Python entry points must be compatible with the Cloud Run Functions framework (functions-framework or direct HTTP handler).

---

## 3. Database

Use **Firestore** (Cloud Firestore in Native mode) in the same GCP project as the Cloud Run Function. Use the `google-cloud-firestore` client library.

It should use a prefix on all collections. 

---

## 4. Storage

Use **Google Cloud Storage** in the same GCP project for file/attachment storage. Use the `google-cloud-storage` client library.

---

## 5. Languages

Only the following languages/technologies may be used:

- **Python** — backend logic, Cloud Run handlers
- **HTML** — page structure
- **CSS** — styling
- **JavaScript** — client-side interactivity

No other languages, frameworks, or runtimes.

---

## 6. Python Dependencies

Minimise Python dependencies. Prefer:
- Python standard library
- `google-cloud-firestore`
- `google-cloud-storage`
- `functions-framework` (Cloud Run Functions)

Avoid adding third-party packages unless absolutely necessary. Every new dependency must be justified.

---

## 7. No External CSS or JavaScript

**No external resources are permitted.** This means:
- No CDN links (no Bootstrap, Tailwind, jQuery, etc.)
- No external fonts (no Google Fonts, Adobe Fonts, etc.)
- No external icon fonts (no Font Awesome, Bootstrap Icons, etc.)
- All CSS and JS must be written and served from within the project

**Icons:** Use inline SVGs embedded directly in HTML.

**Exception — Square Web Payments SDK:** Square requires its card-entry SDK to be loaded from Square's own servers (it cannot be self-hosted), so it is the one permitted external script:
- Only the official SDK URL may be loaded: `https://web.squarecdn.com/v1/square.js` (production) or `https://sandbox.web.squarecdn.com/v1/square.js` (sandbox).
- Only on the page/view where a card is entered or updated, loaded on demand when that view opens — never globally on every page.
- The Content-Security-Policy is relaxed for Square's domains only on that response; every other page keeps the strict same-origin policy.
- Card details are entered only in Square's form and never touch our servers — the backend receives only Square's one-time card token.
- No other Square (or third-party) CSS, fonts, or scripts.

**Note — Cloud Storage files:** training recordings and materials are uploaded to and served from Google Cloud Storage (`storage.googleapis.com`, rule 4). Allowing that address for uploads, video and downloads in the Content-Security-Policy is permitted; it is data, not CSS or JavaScript.

---

## 8. Security

Design and code with security as a first-class concern:

- **Input validation:** Validate and sanitise all user input on the server side before use
- **Output encoding:** Escape all dynamic content before rendering in HTML to prevent XSS
- **Authentication:** Verify identity on every protected endpoint; never trust client-supplied identity claims without server-side verification
- **Authorisation:** Check permissions on every request; never assume a valid session implies access to all resources
- **No secrets in code:** Store any passwords or secrets in the firestorm database. 
- **CSRF protection:** Implement CSRF tokens on all state-changing form submissions
- **GCP least privilege:** Service accounts must be granted only the minimum IAM roles required
- **HTTPS only:** The application must only be served over HTTPS (Cloud Run enforces this by default)
- **Error messages:** Do not expose internal errors, stack traces, or system details to the client

---

## 9. No Subfolders

All project files must live in the **project root**. No subdirectories. 
---

## 10. Minimal File Count

Keep the total number of files as small as possible. Consolidate by type:

- All shared/common CSS in one file per user type (e.g., one file for admin, one for client)
- All JS for a given user type in one file
- Avoid creating new files when content can reasonably be added to an existing file

---

## 11. Admin / Client Separation

Admin-facing and client-facing code must be in **separate files** for each layer:

| Layer | Admin file | Client file |
|---|---|---|
| HTML | `admin.html` | `client.html` |
| CSS | `admin.css` | `client.css` |
| JavaScript | `admin.js` | `client.js` |
| Python | `admin_routes.py` | `client_routes.py` |

Shared utilities (if any) may go in a dedicated shared file (e.g., `shared.py`, `shared.css`) only if the duplication cost clearly outweighs the added file.

---

## 12. Design 

It should be clean modern white design 
Don't use alert style popups. Use toast notifications instead. 

## 13. Design System — Clean Modern White Dashboard

All UI in this project must match the following design language. No external CSS,
fonts, icon fonts, or JS libraries — everything is hand-written and self-served.

### Design Tokens

Declare these on `:root` at the top of every stylesheet and always reference the
variables rather than hard-coding values:

```css
:root {
    --bg-dark: #f8fafc;        /* app background (a very light slate, not white) */
    --bg-sidebar: #ffffff;
    --bg-panel: #ffffff;
    --border-color: #e2e8f0;
    --accent: #4f46e5;         /* indigo */
    --accent-hover: #4338ca;
    --text-main: #0f172a;      /* near-black slate */
    --text-muted: #64748b;
    --success: #10b981;
    --danger: #ef4444;
    --font-base: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto,
                 Helvetica, Arial, sans-serif;
    --radius: 12px;
}
```

Supporting greys (used directly, all from the Tailwind slate ramp): `#f1f5f9`
(hover fills, code/pill backgrounds), `#cbd5e1` (inactive toggle), `#475569` /
`#334155` (secondary body text), `#94a3b8` (muted rules/borders).

Semantic tints, always as a pale background + dark text pair:
- success: `#d1fae5` bg / `#065f46`–`#047857` text
- danger: `#fee2e2` bg / `#991b1b`–`#b91c1c` text
- info: `#dbeafe` / `#eff6ff` bg, `#3b82f6` accent line, `#1e3a8a`–`#2563eb` text
- warning/partial: `#f59e0b` accent line, `#b45309` text
- accent-selected: `#e0e7ff` bg with `--accent` text

### Global Base

- `* { box-sizing: border-box; margin: 0; padding: 0; font-family: inherit; }`
- `html, body { height: 100% }`; body uses `--bg-dark`, `--text-main`,
  `--font-base`, and `overflow: hidden` for the app shell (inner regions scroll).
- `button, input, select, textarea { font-family: inherit; font-size: inherit;
  color: inherit; }`
- System font stack only. Monospace (`monospace`, or
  `'JetBrains Mono', 'Fira Code', monospace`) is reserved for IDs, keys, paths,
  and code blocks.

### Typography

- `h1` 1.75rem / 600 — page title only, with a muted one-line `<p>` beneath it.
- `h2` 1.25rem / 600 — panel and modal titles.
- `h3` 1.1rem / 500 — section titles inside a panel.
- `p` line-height 1.5, colour `--text-muted` by default.
- Body/controls sit at 0.9–0.95rem; small print and labels at 0.8–0.85rem;
  pills and micro-labels at 0.7–0.75rem, often `uppercase` with
  `letter-spacing: 0.04em` and weight 600–700.

### Layout

Full-height flex shell: fixed sidebar + scrolling content.

- `.dashboard` — `display:flex; height:100%`.
- `.sidebar` — 260px fixed (`width` and `min-width`, `flex-shrink:0`), white,
  `border-right: 1px solid var(--border-color)`, padding `1.5rem 1rem`, its own
  `overflow-y:auto`. Logo (inline SVG in `--accent` + wordmark) at top with
  `2.5rem` bottom margin; nav buttons in a `0.5rem` gap column; a
  `margin-top:auto` footer block, separated by a top border, holds Logout.
- `.content` — `flex:1; min-width:0; overflow-y:auto; padding: 2rem 3rem`.
- Views are `<section class="view">` swapped by toggling `display`, entering with
  a 0.3s `fadeIn` (opacity 0 + `translateY(10px)` → 0).
- `.view-header` — flex, `space-between`, `align-items:flex-start`,
  `margin-bottom:2rem`: title block on the left, action buttons on the right.
- Master/detail screens use `display:grid; grid-template-columns: 300px 1fr;
  gap:1.5rem` with `height: calc(100vh - 150px)`.
- Spacing rhythm is a 0.25rem scale: 0.5 / 0.75 / 1 / 1.5 / 2 / 3rem. Panels get
  `1.5rem`–`2rem` internal padding.

### Panels & Cards

One panel class does the heavy lifting:

```css
.glass-panel {
    background: var(--bg-panel);
    border: 1px solid var(--border-color);
    border-radius: var(--radius);
    box-shadow: 0 4px 6px -1px rgba(0,0,0,0.05), 0 2px 4px -1px rgba(0,0,0,0.03);
}
```

Nested items (list rows, cards inside a panel) are flatter: white, 1px border,
8–10px radius, and a barely-there shadow (`0 1px 3px rgba(0,0,0,0.04)`).
Disabled/revoked rows get `opacity: 0.6` and a `#f8fafc` background. Shadows are
always soft, low-opacity black — never coloured, never heavy.

Summary/stat cards: white, 1.5rem padding, `var(--radius)`, centred column with a
0.85rem muted label above a 1.75rem/700 value, and a 4px coloured `border-top`
that matches the state (success/danger/warning), the value text colour matching.

### Buttons

```css
.btn {
    display: inline-flex; align-items: center; justify-content: center;
    gap: 0.5rem;
    padding: 0.6rem 1.2rem;
    border-radius: 8px;            /* buttons are 8px, panels are 12px */
    font-size: 0.9rem; font-weight: 500;
    border: 1px solid transparent;
    cursor: pointer;
    transition: all 0.2s ease;
}
```

- `.btn.primary` — `--accent` fill, white text; hover darkens to `--accent-hover`
  and lifts with `transform: translateY(-1px)`.
- `.btn.danger` — pale `#fee2e2` with `--danger` text; hover inverts to a solid
  `--danger` fill with white text.
- `.btn.small` — `0.4rem 0.8rem` / 0.8rem.
- `.btn.icon-only` — transparent with a `--border-color` border and muted icon;
  hover fills `#f1f5f9`.
- Buttons carry a 16px inline SVG before the label where it aids scanning.
- Use toggle switches, not checkboxes, for on/off settings

### Forms

- `.form-group` with `margin-bottom: 1.5rem`; `label` is block, 0.9rem, weight
  500, `0.5rem` below; `small` hint text is muted, 0.4rem below the control.
- Inputs/textareas: full width, `0.75rem 1rem` padding, white, 1px
  `--border-color`, 8px radius, 0.95rem.
- Focus is consistent everywhere: `outline:none`, border becomes `--accent`, plus
  `box-shadow: 0 0 0 3px rgba(79,70,229,0.1)`.
- Filter-bar controls (`.small-select`, `.small-input`) are 34px tall, 0.85rem,
  6px radius, with a 2px focus ring. Selects use `appearance:none` and an inline
  data-URI SVG chevron at `right 0.5rem center`.
- Toggle switches instead of bare checkboxes for view options: 34×20px `#cbd5e1`
  pill (999px radius) with a 16px white knob, shadowed, sliding `translateX(14px)`
  and turning `--accent` when checked; the real `<input>` is visually hidden.
- Search boxes inside a panel are borderless with an `#f1f5f9` fill.
- `.form-actions` — flex, right-aligned, `gap:1rem`, `margin-top:2rem`.
- Long hints collapse into a 15px round `?` help chip (`.field-help`): `#e2e8f0`
  bg, muted text, `cursor:help`, native `title` tooltip, `--accent` on hover/focus.

### Modals

- `.modal` — fixed full-screen overlay, `rgba(15,23,42,0.4)` with
  `backdrop-filter: blur(4px)`, `display:none` → `.active { display:flex }`,
  centred.
- `.modal-content` — white, 2rem padding, 12px radius, `max-width:500px`
  (widen per-modal where needed), `max-height:90vh; overflow-y:auto`, drop shadow
  `0 20px 25px -5px rgba(0,0,0,0.1)`. It also carries `.glass-panel`.
- `.modal-header` — flex `space-between`, 1.5rem below, with an `×` close button
  that is borderless, muted, 1.5rem, darkening on hover.

### Feedback — Toasts, Never Alerts

Never use `alert()`, `confirm()`, or `prompt()`. All feedback goes through toasts;
confirmations go through a modal.

- `#toast-container` is fixed bottom-right (`2rem`, `2rem`), a column with
  `0.75rem` gap, `z-index:1000`.
- `.toast` — white, `1rem 1.5rem`, `var(--radius)`, 1px border, shadow
  `0 10px 15px -3px rgba(0,0,0,0.1)`, 0.9rem/500, `min-width:200px`, and a 4px
  `border-left` coloured by type: `.success` → `--success`, `.danger` →
  `--danger`, `.info` → `--accent`.
- Entry: 0.3s `cubic-bezier(0.16,1,0.3,1)` from `translateY(100%)` + opacity 0.
  Auto-dismiss after 3s by fading and sliding back down, then removing the node.
- Helper signature: `showToast(message, type = 'success')`, setting text with
  `innerText`.

### Status Indicators

- `.status-pill` — 999px radius, 0.7rem/700, uppercase, `letter-spacing:0.04em`,
  `0.15rem 0.55rem` padding, pale-tint background with dark matching text.
- `.status-badge` — 12px radius, 0.75rem/600, uppercase, same tint pairs.
- `.badge` / `.path-pill` / id chips — `#e2e8f0` or `#f1f5f9`, 4px radius,
  0.7–0.8rem, monospace for identifiers.
- Callout boxes (`.info-box`) — tinted background, 8px radius, 3px coloured
  `border-left`, a 0.7rem uppercase label, then 0.85rem body text.

### Lists, Trees & Tables

- List rows: `1rem` padding, `1px solid var(--border-color)` bottom divider,
  `cursor:pointer`, `transition: background 0.2s`; hover and selected states both
  use `#e0e7ff`.
- Tree folders: a clickable `.folder-title` row (6px radius, `#f1f5f9` hover,
  `user-select:none`) whose chevron SVG rotates 90° when open; children are
  indented `1.5rem` behind a `1px dashed var(--border-color)` left rule.
- Tables: `border-collapse: collapse`, `1rem` cell padding, left-aligned, 1px
  bottom border per row; `th` is `#f1f5f9`, 0.85rem/600, uppercase, muted; rows
  hover `#f8fafc`. Sortable headers add a `↕ / ↑ / ↓` arrow via `::after`, at 0.3
  opacity until active, then full opacity in `--accent`.
- Tabs: borderless buttons, `0.75rem 0.25rem`, muted, `border-bottom: 2px solid
  transparent`; active tab turns `--accent` with a matching bottom border. The tab
  strip sits on a 1px bottom border with `1.5rem` gaps.
- Dropdown menus: absolutely positioned white card, 8px radius, 1px border, shadow
  `0 10px 15px -3px rgba(0,0,0,0.1)`, `min-width:220px`, `overflow:hidden`; items
  are full-width left-aligned buttons with `#f1f5f9` hairline dividers, hovering to
  `#f1f5f9` + `--accent` text (danger items hover `#fef2f2` + `--danger`).
- Empty states are centred, muted, with a large low-opacity (0.5) inline SVG above
  a short sentence. Loading states are a centred muted "Loading …" line with 2rem
  padding.

### Icons

Inline SVG only — no icon fonts, no image files. Every icon follows the Feather
convention:

```html
<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
     stroke-width="2" stroke-linecap="round" stroke-linejoin="round">…</svg>
```

Sizes: 24px logo, 18px nav, 16px in buttons, 14px for chevrons, 48px for empty
states. `stroke="currentColor"` always, so icons inherit their context's colour.

### Motion

Restrained and fast. `transition: all 0.2s ease` on interactive elements, 0.3s for
view and toast entrances. The only transforms are the 1px primary-button lift, the
toggle knob slide, and the tree chevron rotation. No parallax, no bounce, no
decorative animation.

### Auth / Standalone Pages

Centred card on the `#f8fafc` background: white, `2.5rem` padding, 16px radius,
`box-shadow: 0 10px 25px rgba(0,0,0,0.05)`, `max-width:400px`, centred text. The
accent-coloured logo SVG sits on top, then an `h2` title, a muted one-line
description, left-aligned form fields, and a full-width primary submit button.

### Rules of Thumb

1. White surfaces on a `#f8fafc` background; depth comes from 1px borders and
   very soft shadows, not from darker fills.
2. Indigo `--accent` is the only saturated colour in the chrome — reserve it for
   the active state, primary actions, focus rings, and links.
3. Radii are consistent by scale: 12px panels/modals/toasts, 8px buttons/inputs/
   nested cards, 6px tree rows and small controls, 4px chips, 999px pills.
4. Every dynamic value is escaped before being written into markup
   (`&`, `<`, `>`, `"`, `'`), and plain text goes in via `innerText`.
5. All CSS lives in one stylesheet per user type; no inline `<style>` blocks
   beyond small page-specific overrides on a standalone page.

## 14. Git Workflow
1. Develop on the Claude branch.
2. Changes reach main through a pull request merged with a merge commit.
3. Straight after merging a pull request into main, fast-forward Claude to main and push it, so the two branches stay identical (the merge commit otherwise leaves Claude one commit behind).
4. Preserve each file's existing line endings (the source files use Windows CRLF).
5. When asked to merge (e.g. "open a PR and merge it"), do it in one step: open the pull request from Claude to main, merge it with a merge commit, then fast-forward Claude to main and push it.
