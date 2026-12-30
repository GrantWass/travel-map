"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/** Links to shared plans and invites carry secret tokens; page counts don't need them. */
function withoutTokens(event: BeforeSendEvent): BeforeSendEvent {
  const url = new URL(event.url);
  const path = url.pathname.replace(/^\/shared-plan\/.+/, "/shared-plan/[token]");
  return { ...event, url: `${url.origin}${path}` };
}

export function WebAnalytics() {
  return <Analytics beforeSend={withoutTokens} />;
}
