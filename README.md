# PHP Icon Name Updater

A lightweight, browser-only tool that updates the icon image filenames inside the **Topics We Cover** and **Industries** sections of a PHP page so they match the text of each `<h6 class="topics-name">` heading.

```html
<!-- before -->
<img src="assets/images/icons/Old Name.png">
<h6 class="topics-name">Healthcare & Life Sciences</h6>

<!-- after -->
<img src="assets/images/icons/Healthcare & Life Sciences.png">
<h6 class="topics-name">Healthcare & Life Sciences</h6>
```

- Pure HTML5 + CSS3 + vanilla JavaScript. No frameworks, no build step, no database.
- The file is read with the browser File API. **It is never uploaded anywhere and PHP is never executed.**
- The download is made by splicing the **original bytes**, so everything outside the changed filenames stays byte-for-byte identical, including whitespace, indentation, line endings (LF/CRLF), quotes, a BOM and the encoding.

---

## Files

| File | Purpose |
|---|---|
| `index.html` | Layout: Dashboard, Code Changes and Final Code tabs |
| `style.css` | Dashboard styling (responsive, desktop and mobile) |
| `script.js` | Parsing, matching, editing, verification and dashboard logic |
| `review.js` | Code Changes and Final Code tabs: diff view, accept/reject, copy/download |
| `review.css` | Dark, Cursor-style editor theme for the review tabs |
| `php-highlighter.js` | Lightweight PHP/HTML syntax highlighter (no external library) |
| `README.md` | This guide |
| `sample/index-with-old-icon-names.php` | Optional test file: your sample page with 5 icons renamed to old names |

---

## 1. Run it locally on Windows

**Option A: just open it (simplest)**

1. Unzip the folder anywhere, for example `C:\Tools\php-icon-name-updater\`.
2. Double-click `index.html`. It opens in your default browser (Chrome, Edge or Firefox).

That's all. The tool needs no server because it makes no network requests.

**Option B: local web server (optional)**

If Python is installed, open *Command Prompt* in the folder and run:

```bat
cd C:\Tools\php-icon-name-updater
python -m http.server 8080
```

Then open <http://localhost:8080>. In VS Code, the *Live Server* extension does the same thing.

## 2. Open it in a browser

Use any current version of Chrome, Edge, Firefox or Safari. The page works offline.

## 3. Upload an `index.php` file

- Drag the file onto the upload area, or click **Browse File**.
- Only `.php` files are accepted (max 10 MB).
- The **Detected Sections** card shows straight away:
  - total lines, line ending and encoding
  - Topics We Cover: Found / Not Found (with the heading line)
  - Industries: Found / Not Found
  - number of topic cards and industry cards
  - number of matched image/name pairs and how many need updating
- Use **Replace file** to load a different file at any time.

## 4. Preview the changes

Click **Preview Changes**. You get:

- **Summary**: topics detected, industries detected, filenames updated, already synchronized, skipped items, and missing/ambiguous items.
- **Comparison table**: Section · Line · Original Image Name · Topic/Industry Name · Updated Image Name · Status (Updated / Already synced / Skipped, with the reason). Filter it with the tabs.
- **Line-level diff**: every changed line, before and after.
- **Safety Validation**: the checks that must all pass before download is enabled (see below).

If every icon already matches, you'll see *"All icon filenames are already synchronized"* and there is nothing to download.

## 5. Download the updated `index.php`

Click **Download Updated index.php**. The file keeps its original name.

- Your original file is never modified. The browser saves a new copy to your Downloads folder.
- If a file with the same name is already in Downloads, the browser may save it as `index (1).php`. Rename it before uploading, or turn on "Ask where to save each file" in your browser settings.
- **Reset** clears the file, preview, results and messages so you can process another file.

> The tool changes the **references** in the HTML, not the image files. Make sure the icons on the server are named exactly like the topic text (e.g. `Healthcare & Life Sciences.png`).

### Review the code: Code Changes tab

After uploading, open the **Code Changes** tab, or click **Review Code Changes** on the dashboard. The file is processed automatically if you haven't clicked Preview yet.

- **Side-by-side diff** of the real original source (left) and the real generated source (right). Removed lines are red and added lines are green. The exact characters that changed get a darker highlight.
- Line numbers on both sides, PHP/HTML syntax highlighting, and the original indentation.
- Both panes **scroll together**, vertically and horizontally, so lines always stay aligned.
- **Split / Unified** switch. Phones start in Unified.
- **Hide unchanged lines** shows only the changes plus 3 lines of context. Click a "⋯ unchanged lines" bar to expand it. This is switched on automatically for very large files.
- **↑ / ↓** (or **Alt+↑ / Alt+↓**) jump between changes. The strip on the right shows every change; click a mark to jump to it.
- **Accept All Changes / Reject All Changes**, plus **Accept / Reject / Undo** on each change block.

**Copy and download work without accepting.** These buttons are always available:

| Button | What you get |
|---|---|
| **Copy Updated Code** | The complete proposed PHP file, with or without review |
| **Download Updated PHP** | The same complete proposed file, as a download |
| **Copy Accepted Code** | The complete file with *only* the changes you accepted (enabled once you accept something) |

### Final Code tab

The **Final Code** tab shows the complete, ready-to-use PHP file, with **Copy Code** and **Download PHP** buttons:

| Review state | Final Code shows |
|---|---|
| Not reviewed yet | The proposed updated code |
| All accepted | The accepted code |
| All rejected | Your original file, byte-for-byte |
| Mixed | All changes except the rejected ones (pending changes are included) |

Lines that differ from the original are marked with ● in the gutter. Every final version, including mixed accept/reject combinations, goes through the same safety checks as the full update; the result is shown under **Safety checks**.

**Notes on copying**
- The clipboard gets the complete file, not just the changed lines.
- If the file starts with an invisible UTF-8 BOM, it is left out of the clipboard so it can't break PHP headers when pasted. Downloads keep the file exactly as it was.
- If your browser blocks clipboard access, a dialog opens with the full code already selected. Press Ctrl+C.

## 6. Publish the tool on Hostinger (or any host)

The tool is a static site, so it runs on any hosting. No PHP, Node.js or database needed.

**Hostinger (hPanel)**

1. Log in to hPanel → **Websites** → **Manage** next to your domain.
2. Open **Files → File Manager** and go to `public_html`.
3. Create a folder, e.g. `icon-updater`.
4. Upload these six files into that folder: `index.html`, `style.css`, `script.js`, `review.css`, `review.js` and `php-highlighter.js`.
5. Open `https://yourdomain.com/icon-updater/`.

**cPanel hosting**: same steps, using **File Manager** → `public_html` → new folder → **Upload**.

**Tips**

- Don't put any `index.php` inside the tool's folder. Most servers load `index.php` before `index.html`.
- To keep the tool private, protect the folder with a password: hPanel → **Advanced → Password Protect Directories**, or cPanel → **Directory Privacy**.
- Hosting the tool doesn't change how it works: files are still processed only in the visitor's browser.

---

## How detection works

Everything is analysed dynamically. The tool never relies on line numbers, file length or item counts.

1. **Masking.** PHP blocks (`<?php … ?>`, `<?= … ?>`) and HTML comments (`<!-- … -->`) are blanked out in a working copy. Commented-out sections and PHP code can never be matched or edited.
2. **Parsing.** A small parser records the exact start and end position of every tag. It handles single or double quotes, extra attributes, any indentation or blank lines, and PHP between sections.
3. **Sections.** A heading (`<h1>`–`<h6>`) whose visible text is exactly *Topics We Cover* or *Industries* is located (case-insensitive, extra spaces and inline tags ignored). Its section is the nearest enclosing `<section>`. If there is no `<section>`, the smallest container that holds the cards but not the other target heading is used.
4. **Cards.** For each `<h6 class="topics-name">` in a section, the tool walks up to the smallest container that holds that one name and an `<img>`. It stops at neighbouring cards, so a name can never borrow another card's image.
5. **Filename.** Only the filename part of `src` is replaced. The directory path, the extension (`.png`, `.svg`, …), any `?query`/`#hash` and all other attributes are kept. If the current `src` has no extension, `.png` is added.
6. **Name text.** Entities are decoded (`&amp;` → `&`, `&nbsp;` → space), repeated whitespace is collapsed to one space, and invisible characters are removed. This gives the text exactly as the browser displays it. Case, spaces, hyphens, ampersands and commas are kept. Names are never turned into slugs.

### Items that are skipped (never guessed)

| Situation | Result |
|---|---|
| Card has a name but no image | Skipped, listed in warnings |
| Image has no matching name | Skipped, listed in warnings |
| More than one image in a card | Skipped |
| Name or `src` contains PHP code | Skipped |
| Name contains `/ \ : * ? " < > \| #` | Skipped (invalid filename / URL) |
| Unquoted `src` and a name with spaces | Skipped |
| Two separate sections with the same heading | Whole section skipped |
| Duplicate names | Updated, with a note that both cards use the same icon |
| `srcset` present | `src` updated, `srcset` left untouched (noted) |

### Missing sections

- One section missing: the other one is still processed, with a warning.
- Both missing: the file is not modified and an error is shown.

## Safety validation (all must pass before download)

1. Target sections were inspected.
2. Every edit lies inside the filename portion of an icon `<img src>` within a target section, and touches no PHP or comments.
3. Every other byte of the file is identical to the original.
4. The encoding is preserved (UTF-8, UTF-8 with BOM, or other encodings in byte-preserving mode).
5. The tag-by-tag comparison of the original and updated file shows differences only inside icon `<img>` filenames.
6. All PHP blocks and comments are identical.
7. A re-scan of the updated file finds the same sections, the same names and 0 pending updates.
8. The line count is unchanged.

If any check fails, the download is blocked and the reason is shown.

## Customising

Open `script.js` and edit the `CONFIG` block at the top:

```js
sections: [
  { key: 'topics',     label: 'Topics We Cover', short: 'Topics',     heading: /^topics we cover$/i },
  { key: 'industries', label: 'Industries',      short: 'Industries', heading: /^industries$/i }
],
nameTag: 'h6',
nameClass: 'topics-name',
defaultExtension: '.png',
```

For example, to also accept "Industries We Serve", change the regex to `/^industries( we serve)?$/i`.

## Troubleshooting

- **"Section was not found"**: the heading text must be exactly *Topics We Cover* / *Industries*, and it must not be commented out or generated by PHP.
- **"No `<img>` was found inside this card"**: the card's image may be missing, commented out, or set as a CSS background.
- **Nothing happens on drop**: make sure the file ends in `.php`.
#   P H P - I c o n - N a m e - U p d a t e r  
 