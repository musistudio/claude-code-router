import assert from "node:assert/strict";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RoutingView } from "@ccr/ui/pages/home/components/routing.tsx";
import { AppI18nContext, appCopy } from "@ccr/ui/pages/home/shared/i18n.tsx";
import { appConfigFixture } from "../fixtures/index.ts";

function renderRouting(config = appConfigFixture()) {
  return renderToStaticMarkup(
    <RoutingView
      addRule={() => undefined}
      config={config}
      editRule={() => undefined}
      moveRule={() => undefined}
      providers={config.Providers}
      removeRule={() => undefined}
      updateFallback={() => undefined}
      updateRule={() => undefined}
      updateUnknownModel={() => undefined}
    />
  );
}

test("RoutingView renders the Unknown model control next to Default on failure", () => {
  const html = renderRouting();
  assert.match(html, /Default on failure/);
  assert.match(html, /Unknown model/);
  assert.match(html, /Use default routing/);
  assert.match(html, /Return an error/);
});

test("RoutingView renders the Chinese Unknown model control", () => {
  const config = appConfigFixture();
  const html = renderToStaticMarkup(
    <AppI18nContext.Provider value={appCopy.zh}>
      <RoutingView
        addRule={() => undefined}
        config={config}
        editRule={() => undefined}
        moveRule={() => undefined}
        providers={config.Providers}
        removeRule={() => undefined}
        updateFallback={() => undefined}
        updateRule={() => undefined}
        updateUnknownModel={() => undefined}
      />
    </AppI18nContext.Provider>
  );
  assert.match(html, /默认失败处理/);
  assert.match(html, /未知模型/);
  assert.match(html, /使用默认路由/);
  assert.match(html, /返回错误/);
});
