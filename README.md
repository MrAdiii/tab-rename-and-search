# Tab Rename

Chrome/Edge (Manifest V3) extension to rename tabs, use an emoji (with optional colored background) as the favicon, keep favorite names, and jump between tabs with a search box.

## Install
1. Open `chrome://extensions` (or `edge://extensions`), enable **Developer mode**.
2. **Load unpacked** → select this folder. After updating files, click the reload icon on the extension (and accept any new permission prompt), then refresh your pages.

## Rename
- **Right-click anywhere on a page → Tab Rename**
  - Your **favorites** are listed at the top; one click applies one.
  - **Rename this tab** opens the dialog:
    - **Name** and **How to use this name**: replace the page's title, or put the name *before* / *after* the page's live title (e.g. `Work – Inbox (3)`), so counters and page changes still show.
    - **Emoji** (type/paste any emoji, Win + . for the keyboard, or pick from Recent), **icon background color**, favicon / in-title options.
    - **Always rename** (unticked by default) remembers the rename, with a scope: **this page** (the path; `#/route` hashes are always included; tick **Match ?query** and/or **Match #anchor** to include those too, so the rule needs the exact full address), **whole site** (that host and its subdomains), or **whole domain** (the parent domain, e.g. `sharepoint.com`). A page rule beats a site rule.
    - **Favorites** side panel: click to fill, double-click to apply, **Save as favorite** (same name = update; saves the mode, color, and always/scope too).
    - **🚫 Never rename on this site** adds the site to the never-touch list.
  - **Reset tab name and icon** restores the page's own title and icon and removes the rule that applies to it.
  - **Manage favorites** opens the options page.
- **Alt+Shift+R** opens the rename dialog.

## Tab switcher (Alt+Q or toolbar icon)
- Type part of a tab's name or address; ↑/↓ to move, **Enter** to jump (across windows), **Esc** to close. 🗑 closes a tab.
- Empty box = most-recently-used first, so Alt+Q then Enter returns to your previous tab.
- Open tabs always come first. When you type, matching **bookmarks and history** appear below a divider (already-open pages are not repeated); Enter opens them in a new tab.

## Options page
Favorites (edit, reorder, delete, what applying one does), export/import favorites, always-renamed pages and sites, the never-touch site list, and current keyboard shortcuts.

## Notes
- Chrome does not let extensions add items to the tab-strip right-click menu, so the menu lives on the page (and the toolbar icon).
- Doesn't work on `chrome://` pages, the Web Store, or the built-in PDF viewer (badge shows N/A).
- One-off renames stick to the tab across navigations and reloads and clear when the tab closes or the browser restarts. "Always" rules persist.
- Favorites and the never-touch list sync via your browser profile; always-rename rules are stored on this computer.
- Permissions: `tabs`, `bookmarks` and `history` power the switcher (Chrome words them as reading your browsing history and bookmarks). Everything stays on your computer.
- Extensions cannot color the tab itself; the icon background is the closest option.
