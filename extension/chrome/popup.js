const importUrlInput = document.getElementById("import-url");
const importButton = document.getElementById("import-button");
const domainPreview = document.getElementById("domain-preview");
const domainList = document.getElementById("domain-list");
const statusElement = document.getElementById("status");
const grabSiteButton = document.getElementById("grab-site-button");
const siteDetectHint = document.getElementById("site-detect-hint");
const tokenList = document.getElementById("token-list");

document.addEventListener("DOMContentLoaded", () => {
  void restoreLastImportUrl();
  void inspectActiveTabForProvider();
});

grabSiteButton?.addEventListener("click", () => {
  void grabAndSendActiveSite();
});

importButton.addEventListener("click", () => {
  void runImport();
});

async function restoreLastImportUrl() {
  const stored = await chrome.storage.local.get(["lastImportUrl"]);
  if (typeof stored.lastImportUrl === "string") {
    importUrlInput.value = stored.lastImportUrl;
  }
}

async function runImport() {
  const importUrl = normalizeImportUrl(importUrlInput.value);
  if (!importUrl) {
    renderDomains([]);
    setStatus("Paste the import URL copied from miwu.", "error");
    return;
  }

  importButton.disabled = true;
  try {
    await chrome.storage.local.set({ lastImportUrl: importUrl });
    setStatus("Reading miwu import job...");
    const job = await fetchImportJob(importUrl);
    const domains = Array.isArray(job.domains) ? job.domains.map(normalizeDomain).filter(Boolean) : [];
    if (domains.length === 0) {
      throw new Error("miwu import job does not include any domains.");
    }
    renderDomains(domains);

    await ensureHostPermissions(domains);

    setStatus(`Reading cookies for ${domains.join(", ")}...`);
    const cookies = await readCookiesForDomains(domains);
    setStatus(`Reading localStorage for ${domains.join(", ")}...`);
    const localStorageEntries = await readLocalStorageForDomains(domains, cookies);

    if (cookies.length === 0 && localStorageEntries.length === 0) {
      throw new Error("No cookies or localStorage entries were found for the selected domains.");
    }

    setStatus(`Sending ${cookies.length} cookies and ${localStorageItemCount(localStorageEntries)} localStorage items to miwu...`);
    const result = await submitCookies(importUrl, cookies, localStorageEntries, domains);
    setStatus(
      `Imported ${result.cookieImported ?? 0} cookies and ${result.localStorageImported ?? 0} localStorage items. Skipped ${result.skipped ?? 0}.`,
      "ok"
    );
  } catch (error) {
    setStatus(formatError(error), "error");
  } finally {
    importButton.disabled = false;
  }
}

function renderDomains(domains) {
  domainList.textContent = "";
  domainPreview.hidden = domains.length === 0;
  for (const domain of domains) {
    const item = document.createElement("span");
    item.className = "domain-pill";
    item.textContent = domain;
    item.title = domain;
    domainList.appendChild(item);
  }
}

async function fetchImportJob(importUrl) {
  const response = await fetch(importUrl, {
    headers: {
      "x-miwu-login-import": "chrome-extension"
    }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.error?.message || `miwu import job request failed (${response.status}).`);
  }
  if (!body.job || body.job.status !== "pending") {
    throw new Error(`miwu import job is ${body.job?.status || "unavailable"}.`);
  }
  return body.job;
}

async function submitCookies(importUrl, cookies, localStorage, domains) {
  const response = await fetch(`${importUrl.replace(/\/+$/, "")}/cookies`, {
    body: JSON.stringify({
      cookies,
      domains,
      localStorage,
      source: {
        browser: "chrome",
        extension: chrome.runtime.getManifest().version
      }
    }),
    headers: {
      "content-type": "application/json",
      "x-miwu-login-import": "chrome-extension"
    },
    method: "POST"
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.error?.message || `miwu cookie import failed (${response.status}).`);
  }
  return body.result || {};
}

async function readCookiesForDomains(domains) {
  const cookies = [];
  for (const domain of domains) {
    cookies.push(...await chrome.cookies.getAll({ domain }));
  }
  return dedupeCookies(cookies);
}

async function readLocalStorageForDomains(domains, cookies) {
  const origins = localStorageOriginsForDomains(domains, cookies);
  const entries = [];
  for (const origin of origins) {
    const entry = await readLocalStorageForOrigin(origin).catch(() => undefined);
    if (entry && Object.keys(entry.items).length > 0) {
      entries.push(entry);
    }
  }
  return entries;
}

async function readLocalStorageForOrigin(origin) {
  const tab = await chrome.tabs.create({
    active: false,
    url: `${origin}/`
  });
  try {
    await waitForTabLoad(tab.id, 15000);
    const [frameResult] = await chrome.scripting.executeScript({
      func: () => {
        const items = {};
        for (let index = 0; index < window.localStorage.length; index += 1) {
          const key = window.localStorage.key(index);
          if (key !== null) {
            items[key] = window.localStorage.getItem(key) || "";
          }
        }
        return {
          items,
          origin: window.location.origin
        };
      },
      target: { tabId: tab.id },
      world: "MAIN"
    });
    const result = frameResult?.result;
    if (!result || !allowedLocalStorageOrigin(result.origin, origin)) {
      return undefined;
    }
    return result;
  } finally {
    if (tab.id !== undefined) {
      await chrome.tabs.remove(tab.id).catch(() => undefined);
    }
  }
}

function waitForTabLoad(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) {
        return;
      }
      done = true;
      chrome.tabs.onUpdated.removeListener(listener);
      window.clearTimeout(timeout);
      resolve();
    };
    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        finish();
      }
    };
    const timeout = window.setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function dedupeCookies(cookies) {
  const seen = new Set();
  const result = [];
  for (const cookie of cookies) {
    const partitionKey = cookie.partitionKey ? JSON.stringify(cookie.partitionKey) : "";
    const key = `${cookie.storeId || ""}\n${cookie.domain}\n${cookie.path}\n${cookie.name}\n${partitionKey}`;
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cookie);
    }
  }
  return result;
}

function localStorageOriginsForDomains(domains, cookies) {
  const origins = new Set();
  for (const domain of domains) {
    if (domain === "localhost" || isIpAddress(domain)) {
      origins.add(`http://${domain}`);
      origins.add(`https://${domain}`);
    } else {
      origins.add(`https://${domain}`);
    }
  }

  for (const cookie of cookies) {
    const host = normalizeDomain(cookie.domain);
    if (!host || !cookie.hostOnly || !domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
      continue;
    }
    origins.add(`${cookie.secure === false ? "http" : "https"}://${host}`);
  }

  return [...origins];
}

function allowedLocalStorageOrigin(actualOrigin, requestedOrigin) {
  try {
    const actual = new URL(actualOrigin);
    const requested = new URL(requestedOrigin);
    return actual.protocol === requested.protocol && actual.hostname === requested.hostname && actual.port === requested.port;
  } catch {
    return false;
  }
}

function localStorageItemCount(entries) {
  return entries.reduce((count, entry) => count + Object.keys(entry.items || {}).length, 0);
}

function originsForDomains(domains) {
  return [...new Set(domains.flatMap((domain) => {
    if (domain === "localhost" || isIpAddress(domain)) {
      return [
        `http://${domain}/*`,
        `https://${domain}/*`
      ];
    }
    return [
      `http://${domain}/*`,
      `https://${domain}/*`,
      `http://*.${domain}/*`,
      `https://*.${domain}/*`
    ];
  }))];
}

async function ensureHostPermissions(domains) {
  const origins = originsForDomains(domains);
  const granted = await chrome.permissions.contains({ origins });
  if (granted) {
    return;
  }
  throw new Error(
    [
      `miwu Login Import does not have Chrome site access for ${domains.join(", ")}.`,
      "Reload the unpacked extension after updating it, then grant the extension site access for the requested domains in Chrome extensions settings."
    ].join(" ")
  );
}

function normalizeImportUrl(value) {
  const raw = value.trim();
  if (!raw) {
    return "";
  }
  try {
    const url = new URL(raw);
    if (!["127.0.0.1", "localhost"].includes(url.hostname)) {
      return "";
    }
    if (!/^\/chrome-import\/jobs\/[^/]+\/?$/.test(url.pathname)) {
      return "";
    }
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url.toString();
  } catch {
    return "";
  }
}

function normalizeDomain(value) {
  return typeof value === "string"
    ? value.trim().replace(/^\*\./, "").replace(/^\./, "").toLowerCase()
    : "";
}

function isIpAddress(value) {
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) || value.includes(":");
}

function setStatus(message, kind = "") {
  statusElement.textContent = message;
  statusElement.className = `status ${kind}`.trim();
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

let activeSiteSnapshot = null;

async function inspectActiveTabForProvider() {
  if (!grabSiteButton || !siteDetectHint || !tokenList) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
      siteDetectHint.textContent = "Open a provider console or New-API dashboard to grab it in one click.";
      grabSiteButton.disabled = true;
      return;
    }
    const origin = new URL(tab.url).origin;
    const hostName = new URL(tab.url).hostname.replace(/^api\./i, "");
    activeSiteSnapshot = { baseUrl: `${origin}/v1`, name: hostName, origin, source: tab.url, tokens: [] };
    siteDetectHint.textContent = `Current site: ${origin}`;

    const [frame] = await chrome.scripting.executeScript({
      func: async () => {
        try {
          const userRaw = window.localStorage.getItem("user");
          const user = userRaw ? JSON.parse(userRaw) : null;
          const headers = {};
          if (user?.id) headers["New-Api-User"] = String(user.id);
          const resp = await fetch("/api/token/?p=0&size=8", { credentials: "include", headers });
          if (!resp.ok) return { isNewApi: Boolean(user?.id), tokens: [] };
          const json = await resp.json().catch(() => null);
          const list = Array.isArray(json?.data?.items)
            ? json.data.items
            : Array.isArray(json?.data)
              ? json.data
              : [];
          const tokens = list
            .filter((item) => item && typeof item.key === "string" && item.key.trim())
            .map((item) => ({
              key: item.key.startsWith("sk-") ? item.key : `sk-${item.key}`,
              name: item.name || "Token"
            }));
          return { isNewApi: true, tokens };
        } catch {
          return { isNewApi: false, tokens: [] };
        }
      },
      target: { tabId: tab.id },
      world: "MAIN"
    });

    const detected = frame?.result;
    if (detected?.isNewApi) {
      activeSiteSnapshot.tokens = detected.tokens || [];
      siteDetectHint.textContent = detected.tokens.length > 0
        ? `New-API detected (${detected.tokens.length} token(s) found) — click any token to push to miwu:`
        : `New-API detected at ${origin}. Click below to send endpoint to miwu.`;
      tokenList.textContent = "";
      for (const item of detected.tokens) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "domain-pill";
        pill.style.cursor = "pointer";
        pill.style.height = "auto";
        pill.style.background = "color-mix(in srgb, #0066dc 12%, Canvas)";
        pill.style.color = "CanvasText";
        pill.textContent = `${item.name} (${item.key.slice(0, 8)}...)`;
        pill.addEventListener("click", () => sendProviderToMiwu({ ...activeSiteSnapshot, apiKey: item.key }));
        tokenList.appendChild(pill);
      }
    }
  } catch {
    // Ignore restricted pages (chrome://, Web Store, etc.).
  }
}

async function grabAndSendActiveSite() {
  if (!activeSiteSnapshot) {
    setStatus("No active HTTP(S) provider tab detected.", "error");
    return;
  }
  const firstToken = activeSiteSnapshot.tokens?.[0]?.key;
  sendProviderToMiwu({ ...activeSiteSnapshot, ...(firstToken ? { apiKey: firstToken } : {}) });
}

function sendProviderToMiwu(payload) {
  const params = new URLSearchParams();
  params.set("baseUrl", payload.baseUrl);
  if (payload.name) params.set("name", payload.name);
  if (payload.apiKey) params.set("apiKey", payload.apiKey);
  if (payload.source) params.set("source", payload.source);
  const deepLink = `miwu://provider/import?${params.toString()}`;
  void chrome.tabs.create({ url: deepLink });
  setStatus(`Sent ${payload.name || payload.baseUrl} to miwu Desktop.`, "ok");
}
