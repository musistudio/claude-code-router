# miwu Login Import Chrome Extension

This unpacked Chrome extension imports cookies and localStorage for explicitly selected domains into miwu's in-app browser.

## Development install

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this `extension/chrome` directory.

After changing extension files, click **Reload** for this unpacked extension in `chrome://extensions`.
The confirmation-page flow uses the site access declared in `manifest.json`; it does not request new host permissions from the page click.

## Flow

1. An agent calls miwu's Chrome login import browser tool, or the user clicks the key button in miwu's in-app browser.
2. miwu opens a one-time confirmation page in the system browser.
3. If the confirmation page opens in Chrome with this extension installed, review the requested domains and click **Confirm and Import**.
4. If the confirmation page opens in another browser, copy the **Extension import URL** from miwu, open the miwu Login Import extension popup in Chrome, paste that URL, and click **Import Selected Domains**.

The extension reads only the domains listed in the miwu job. It does not enumerate all Chrome cookies.

For localStorage, the extension temporarily opens non-active tabs for the selected origins, reads `localStorage`, then closes those tabs.
