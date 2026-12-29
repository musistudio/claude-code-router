(function () {
  "use strict";

  var VERSION = "0.2.0";
  var STYLE_ID = "miwu-provider-buttons-style";
  var OFFICIAL_MIWU_ICON_URL = "https://cdn.miwudesk.top/miwu-icon.png?v=miwu";

  var LINK_PARAMS = [
    "name",
    "base_url",
    "api_key",
    "protocol",
    "icon",
    "source",
    "payload",
    "usage_url",
    "usage_method",
    "usage_headers",
    "usage_body",
    "balance",
    "balance_unit",
    "subscription",
    "subscription_limit",
    "subscription_reset",
    "subscription_unit",
    "subscription_window"
  ];
  var ELEMENT_ATTRIBUTES = LINK_PARAMS.concat(["manifest", "models", "fetch_usage", "description", "color", "color_2", "color_3"]);

  var CSS = [
    /* motion:start */ ".miwu-provider-button{--miwupb-duration-panel:200ms;--miwupb-ease-out:cubic-bezier(0.23, 1, 0.32, 1);--miwupb-duration-brand-sweep:620ms}" /* motion:end */,
    ".miwu-provider-button{--miwupb-brand:#17201c;--miwupb-brand-2:#36624d;--miwupb-brand-3:#dff8eb;position:relative;isolation:isolate;display:grid;grid-template-columns:132px minmax(0,1fr);align-items:center;min-height:86px;width:100%;max-width:420px;padding:13px 16px 13px 12px;overflow:hidden;border:1px solid color-mix(in srgb,var(--miwupb-brand-2) 42%,transparent);border-radius:12px;background:radial-gradient(circle at 14% 22%,color-mix(in srgb,var(--miwupb-brand-3) 34%,transparent) 0,transparent 30%),radial-gradient(circle at 96% 96%,color-mix(in srgb,var(--miwupb-brand-2) 44%,transparent) 0,transparent 46%),linear-gradient(135deg,var(--miwupb-brand),color-mix(in srgb,var(--miwupb-brand-2) 88%,#111 12%));box-shadow:0 10px 26px color-mix(in srgb,var(--miwupb-brand) 22%,transparent),inset 0 1px 0 rgba(255,255,255,.16);box-sizing:border-box;color:#fff;font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,\"Segoe UI\",sans-serif;text-decoration:none;transform:translateY(0);transition:border-color var(--miwupb-duration-panel) var(--miwupb-ease-out),box-shadow var(--miwupb-duration-panel) var(--miwupb-ease-out),transform var(--miwupb-duration-panel) var(--miwupb-ease-out);}",
    ".miwu-provider-button::before{content:\"\";position:absolute;inset:-40% auto -40% -70%;z-index:-1;width:58%;background:linear-gradient(90deg,transparent,rgba(255,255,255,.26),transparent);transform:skewX(-18deg);transition:transform var(--miwupb-duration-brand-sweep) var(--miwupb-ease-out);}",
    ".miwu-provider-button::after{content:\"\";position:absolute;right:-38px;bottom:-52px;z-index:-2;width:132px;height:132px;border-radius:999px;background:radial-gradient(circle,color-mix(in srgb,var(--miwupb-brand-3) 38%,transparent),transparent 68%);opacity:.82;transform:scale(.96);transition:opacity var(--miwupb-duration-panel) var(--miwupb-ease-out),transform var(--miwupb-duration-panel) var(--miwupb-ease-out);}",
    ".miwu-provider-button:hover,.miwu-provider-button:focus-visible{border-color:color-mix(in srgb,var(--miwupb-brand-3) 68%,rgba(255,255,255,.34));box-shadow:0 16px 34px color-mix(in srgb,var(--miwupb-brand) 30%,transparent),0 0 0 1px color-mix(in srgb,var(--miwupb-brand-3) 26%,transparent),inset 0 1px 0 rgba(255,255,255,.22);color:#fff;text-decoration:none;transform:translateY(-3px);}",
    ".miwu-provider-button:hover::before,.miwu-provider-button:focus-visible::before{transform:translateX(320%) skewX(-18deg);}",
    ".miwu-provider-button:hover::after,.miwu-provider-button:focus-visible::after{opacity:1;transform:scale(1.08);}",
    ".miwu-provider-button:active{transform:translateY(-1px) scale(.992);}",
    ".miwupb-provider-icon{position:relative;z-index:1;grid-column:1;grid-row:1;justify-self:start;display:grid;place-items:center;width:48px;height:48px;overflow:hidden;border:1px solid rgba(255,255,255,.46);border-radius:12px;background:linear-gradient(135deg,color-mix(in srgb,var(--miwupb-brand-3) 34%,rgba(255,255,255,.9)),color-mix(in srgb,var(--miwupb-brand-2) 64%,#111 36%));box-shadow:0 8px 18px rgba(0,0,0,.14),inset 0 1px 0 rgba(255,255,255,.42);color:#fff;font-size:15px;font-weight:820;letter-spacing:0;line-height:1;text-shadow:0 1px 2px rgba(0,0,0,.34);transform:rotate(0) scale(1);transition:border-color var(--miwupb-duration-panel) var(--miwupb-ease-out),box-shadow var(--miwupb-duration-panel) var(--miwupb-ease-out),transform var(--miwupb-duration-panel) var(--miwupb-ease-out);}",
    ".miwupb-provider-icon img{box-sizing:border-box;display:block;width:100%;height:100%;background:color-mix(in srgb,#fff 84%,var(--miwupb-brand-3));object-fit:contain;filter:drop-shadow(0 1px 1px rgba(0,0,0,.12));}",
    ".miwupb-provider-mark{display:block;max-width:42px;overflow:hidden;text-align:center;text-overflow:ellipsis;white-space:nowrap;}",
    ".miwupb-flow{display:inline-flex;grid-column:1;grid-row:1;align-items:center;justify-self:end;justify-content:flex-end;gap:8px;width:72px;height:48px;padding:0;border:0;background:transparent;color:rgba(255,255,255,.86);font-size:14px;font-weight:760;line-height:1;box-shadow:none;transform:translateX(0);transition:transform var(--miwupb-duration-panel) var(--miwupb-ease-out);}",
    ".miwupb-miwu-icon{box-sizing:border-box;display:grid;flex:0 0 auto;place-items:center;width:48px;height:48px;overflow:hidden;border:0;border-radius:12px;background:transparent;box-shadow:none;transition:transform var(--miwupb-duration-panel) var(--miwupb-ease-out);}",
    ".miwupb-miwu-icon img{box-sizing:border-box;display:block;width:48px;height:48px;border-radius:12px;}",
    ".miwupb-arrow{display:inline-block;order:-1;line-height:1;transform:translateX(0);transition:transform var(--miwupb-duration-panel) var(--miwupb-ease-out);}",
    ".miwupb-copy{display:grid;min-width:0;gap:2px;padding:0 0 0 6px;}",
    ".miwupb-name{display:block;overflow:hidden;color:#fff;font-size:15px;font-weight:780;line-height:1.25;text-overflow:ellipsis;white-space:nowrap;}",
    ".miwupb-description{display:block;overflow:hidden;color:rgba(255,255,255,.74);font-size:11px;font-weight:650;letter-spacing:0;line-height:1.35;text-overflow:ellipsis;white-space:nowrap;}",
    ".miwu-provider-button:hover .miwupb-provider-icon,.miwu-provider-button:focus-visible .miwupb-provider-icon{border-color:color-mix(in srgb,var(--miwupb-brand-3) 74%,rgba(255,255,255,.54));box-shadow:0 12px 24px rgba(0,0,0,.18),0 0 0 4px color-mix(in srgb,var(--miwupb-brand-3) 16%,transparent),inset 0 1px 0 rgba(255,255,255,.52);transform:rotate(-3deg) scale(1.06);}",
    ".miwu-provider-button:hover .miwupb-flow,.miwu-provider-button:focus-visible .miwupb-flow{transform:translateX(3px);}",
    ".miwu-provider-button:hover .miwupb-miwu-icon,.miwu-provider-button:focus-visible .miwupb-miwu-icon{transform:scale(1.04);}",
    ".miwu-provider-button:hover .miwupb-arrow,.miwu-provider-button:focus-visible .miwupb-arrow{transform:translateX(2px);}",
    "@media (max-width:520px){.miwu-provider-button{grid-template-columns:118px minmax(0,1fr);min-height:92px;padding:12px}.miwupb-provider-icon,.miwupb-provider-icon img,.miwupb-flow,.miwupb-miwu-icon,.miwupb-miwu-icon img{width:44px;height:44px}.miwupb-provider-icon img,.miwupb-miwu-icon,.miwupb-miwu-icon img{border-radius:11px}.miwupb-flow{width:66px;justify-self:end}}",
    "@media (prefers-reduced-motion:reduce){.miwu-provider-button,.miwu-provider-button::before,.miwu-provider-button::after,.miwupb-provider-icon,.miwupb-flow,.miwupb-miwu-icon,.miwupb-arrow{transition:none}.miwu-provider-button:hover,.miwu-provider-button:focus-visible,.miwu-provider-button:hover .miwupb-provider-icon,.miwu-provider-button:focus-visible .miwupb-provider-icon,.miwu-provider-button:hover .miwupb-flow,.miwu-provider-button:focus-visible .miwupb-flow,.miwu-provider-button:hover .miwupb-miwu-icon,.miwu-provider-button:focus-visible .miwupb-miwu-icon,.miwu-provider-button:hover .miwupb-arrow,.miwu-provider-button:focus-visible .miwupb-arrow{transform:none}.miwu-provider-button::before{display:none}}"
  ].join("");

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) {
      return;
    }
    var style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function isPresent(value) {
    return value !== undefined && value !== null && String(value).trim() !== "";
  }

  function stringifyValue(value) {
    if (value === true) {
      return "1";
    }
    if (value === false) {
      return "0";
    }
    if (typeof value === "object") {
      return JSON.stringify(value);
    }
    return String(value);
  }

  function appendParam(params, key, value) {
    if (!isPresent(value)) {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(function (item) {
        if (isPresent(item)) {
          params.append(key, stringifyValue(item));
        }
      });
      return;
    }
    params.append(key, stringifyValue(value));
  }

  function providerUrl(options) {
    options = options || {};
    var params = new URLSearchParams();
    if (isPresent(options.manifest)) {
      params.set("manifest", stringifyValue(options.manifest));
      return "miwu://provider?" + params.toString();
    }
    LINK_PARAMS.forEach(function (key) {
      appendParam(params, key, options[key]);
    });
    appendParam(params, "models", options.models);
    appendParam(params, "fetch_usage", options.fetch_usage);
    return "miwu://provider?" + params.toString();
  }

  function createImage(src, alt) {
    var img = document.createElement("img");
    img.src = src;
    img.alt = alt || "";
    img.loading = "lazy";
    img.decoding = "async";
    return img;
  }

  function providerInitials(name) {
    var words = String(name || "")
      .replace(/[^A-Za-z0-9\u4e00-\u9fff]+/g, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (words.length === 0) {
      return "AI";
    }
    if (words.length === 1) {
      return words[0].slice(0, 2).toUpperCase();
    }
    return (words[0].slice(0, 1) + words[1].slice(0, 1)).toUpperCase();
  }

  function protocolDescription(options) {
    if (options.description) {
      return options.description;
    }
    if (options.manifest) {
      return "Remote provider manifest";
    }
    if (options.protocol) {
      return options.protocol.replace(/_/g, " ");
    }
    return "Import provider to miwu";
  }

  function providerName(options) {
    return options.name || (options.manifest ? "Provider manifest" : "Provider");
  }

  function providerId(options) {
    return providerName(options).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "provider";
  }

  function applyColors(element, options) {
    element.style.setProperty("--miwupb-brand", options.color || "#17201c");
    element.style.setProperty("--miwupb-brand-2", options.color_2 || "#36624d");
    element.style.setProperty("--miwupb-brand-3", options.color_3 || "#dff8eb");
  }

  function createProviderIcon(options) {
    var shell = document.createElement("span");
    shell.className = "miwupb-provider-icon";
    if (options.icon) {
      shell.appendChild(createImage(options.icon, providerName(options)));
      return shell;
    }
    var mark = document.createElement("span");
    mark.className = "miwupb-provider-mark";
    mark.textContent = providerInitials(providerName(options));
    shell.appendChild(mark);
    return shell;
  }

  function createButton(options) {
    options = options || {};
    var button = document.createElement("a");
    button.className = "miwu-provider-button miwu-provider-" + providerId(options);
    button.href = providerUrl(options);
    button.dataset.miwuProviderName = providerName(options);
    button.setAttribute("aria-label", "Import " + providerName(options) + " provider to miwu");
    applyColors(button, options);

    var providerIcon = createProviderIcon(options);

    var flow = document.createElement("span");
    flow.className = "miwupb-flow";

    var miwuIconShell = document.createElement("span");
    miwuIconShell.className = "miwupb-miwu-icon";
    miwuIconShell.appendChild(createImage(OFFICIAL_MIWU_ICON_URL, "miwu"));

    var arrow = document.createElement("span");
    arrow.className = "miwupb-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "→";

    flow.appendChild(miwuIconShell);
    flow.appendChild(arrow);

    var copy = document.createElement("span");
    copy.className = "miwupb-copy";

    var name = document.createElement("span");
    name.className = "miwupb-name";
    name.textContent = providerName(options);

    var description = document.createElement("span");
    description.className = "miwupb-description";
    description.textContent = protocolDescription(options);

    copy.appendChild(name);
    copy.appendChild(description);

    button.appendChild(providerIcon);
    button.appendChild(flow);
    button.appendChild(copy);
    return button;
  }

  function render(target, options) {
    options = options || {};
    var root = typeof target === "string" ? document.querySelector(target) : target;
    if (!root) {
      throw new Error("MIWUProviderButtons.render target not found");
    }
    injectStyles();
    var button = createButton(options);
    if (options.clear !== false) {
      root.textContent = "";
    }
    root.appendChild(button);
    return {
      element: button,
      href: button.href,
      destroy: function () {
        if (button.parentNode) {
          button.parentNode.removeChild(button);
        }
      }
    };
  }

  function attributeOptions(element) {
    var options = {};
    ELEMENT_ATTRIBUTES.forEach(function (name) {
      if (!element.hasAttribute(name)) {
        return;
      }
      var value = element.getAttribute(name);
      options[name] = name === "fetch_usage" && value === "" ? true : value;
    });
    return options;
  }

  function defineElement(name) {
    if (!("customElements" in window) || customElements.get(name)) {
      return;
    }
    customElements.define(name, class extends HTMLElement {
      static get observedAttributes() {
        return ELEMENT_ATTRIBUTES;
      }
      connectedCallback() {
        this.render();
      }
      attributeChangedCallback() {
        if (this.isConnected) {
          this.render();
        }
      }
      render() {
        render(this, attributeOptions(this));
      }
    });
  }

  function defineElements() {
    defineElement("miwu-provider-button");
    defineElement("miwu-provider-buttons");
  }

  window.MIWUProviderButtons = {
    version: VERSION,
    render: render,
    renderButton: render,
    createButton: function (options) {
      injectStyles();
      return createButton(options || {});
    },
    createProviderUrl: providerUrl
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", defineElements, { once: true });
  } else {
    defineElements();
  }
}());
