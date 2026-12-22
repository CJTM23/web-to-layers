# Message codes

Generated from `packages/ir/src/errors.ts` with `npm run errors`. Edit the catalog, not this file.

A code is a letter and three digits. The letter is the severity and the first digit is the stage.

| Letter | Meaning | Where it shows |
|---|---|---|
| `E` | Error. There is no result. | One notice under the buttons, with the way out. |
| `W` | Warning. There is a result, and something is missing. | Grouped by cause under the result. |
| `N` | Note. Nothing was lost. | Last in the same list. |

Only one notice shows at a time. An error replaces a warning and a warning replaces a note, never the other way round. Numbers are not reused.

## 100: Reaching the page

| Code | What the person sees | What to do |
|---|---|---|
| `E101` | There is no page to capture | Open a website in this window, then try again. |
| `E102` | Chrome keeps extensions off this page | Browser settings, new tabs and the Chrome Web Store cannot be captured. Open a regular website and try again. |
| `E103` | This page did not let the capture start | Reload the page and capture it again. |
| `E104` | The page changed during the capture | It was closed, reloaded or sent to another address. Wait until it finishes loading and try again. |
| `E105` | Chrome needs your permission to read local files | Open the extension details in Chrome, turn on “Allow access to file URLs” and try again. |
| `E106` | This page did not load | Chrome is showing an error in its place. Check the address or your connection, then reload. |
| `E107` | Your organization blocks extensions on this site | Ask the person who manages your browser to allow Web to Layers here. |

## 200: Capturing

| Code | What the person sees | What to do |
|---|---|---|
| `E201` | There is nothing visible to capture here | The element is empty or hidden. Pick a larger one, or capture the whole page. |
| `E202` | That element is no longer on the page | Pick it again. |
| `E203` | None of the widths could be captured | Capture the current width on its own, then add the others one at a time. |
| `E204` | This capture is too large | Choose fewer widths or themes, or capture one section with Pick element. |
| `W210` | images were skipped | The site did not let them be downloaded. Their space is kept in the layout. |
| `W211` | embedded frames are missing | They did not answer in time, or the site isolates them. |
| `W212` | transforms were simplified | Figma has no skew or 3D here, so only the position was kept. |
| `W213` | graphics could not be converted | Export them from the site and place them by hand. |
| `W214` | Light and dark could not be forced | Close DevTools on this tab and capture again. |
| `W215` | widths came out different | The window could not reach the size you asked for. |
| `N216` | repeated widths were left out | They matched a board that was already captured. |
| `W217` | The end of the page may be missing | The page kept growing or did not scroll. Capture the last section with Pick element. |
| `W290` | other details to review | See the list for what changed. |

## 300: Handing it over

| Code | What the person sees | What to do |
|---|---|---|
| `W301` | Captured, but not copied | Chrome did not allow the clipboard. Copy it again, or save it as a file. |
| `W302` | This capture is large | You can paste it, but saving it as a file and dropping it on the plugin is faster. |
| `N303` | This capture will not be kept | It is too large to store. Paste it or save it before you close Chrome. |
| `E304` | The file could not be saved | Check the free space and your download folder, then save it again. |

## 400: Reading the capture

| Code | What the person sees | What to do |
|---|---|---|
| `E401` | That is not a Web to Layers capture | Capture a page with the extension, then paste it here or drop the .h2f.json file. |
| `E402` | This capture is damaged | Part of its content is missing. Capture the page again. |
| `E403` | This capture needs a newer plugin | It was made with a later version of the extension. Update the plugin and import it again. |
| `E404` | This capture is from an older version | Update the extension and capture the page again. |
| `E405` | The file could not be read | It may have been moved or be open elsewhere. Choose it again. |
| `E406` | The capture arrived incomplete | Large captures can be cut when pasted. In the extension, choose “Save as a file” and drop it here. |

## 500: Building in Figma

| Code | What the person sees | What to do |
|---|---|---|
| `E501` | The capture has no layers to build | The page was empty when it was captured. Capture it again once it has loaded. |
| `E502` | The import stopped halfway | Undo to remove what was created, then try again. If it repeats, turn off components in the import options. |
| `W510` | fonts were replaced | Install the original fonts and import again to match the page. |
| `W511` | images could not be placed | Their format or size is not supported by Figma. |
| `W512` | vectors could not be drawn | Export them from the site as SVG and place them by hand. |
| `W513` | texts were skipped | See the list to add them by hand. |
| `W514` | instances kept the original text | Edit the text directly in the instance. |
| `W515` | components stayed as frames | Create the component from the frame if you need it. |

## 900: Anything else

| Code | What the person sees | What to do |
|---|---|---|
| `E900` | Something unexpected happened | Try again. If it repeats, copy the details and report the problem. |
