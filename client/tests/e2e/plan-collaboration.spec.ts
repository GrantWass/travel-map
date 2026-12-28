import { expect, test } from "@playwright/test";

test("a shared plan opens from Plans and saves edits in the owner's collection", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One browser is sufficient for the collaboration flow");
  const user = {
    user_id: 2,
    name: "Sam",
    email: "sam@example.com",
    verified: true,
    completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"],
  };
  const empty = { saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], custom_items: [], journeys: [] };
  const shared = { ...empty, collections: ["Chicago"] };
  await page.addInitScript((cachedUser) => {
    window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser));
  }, user);
  await page.route("http://localhost:5001/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (url.pathname === "/users/me/plans") {
      return route.fulfill({ json: url.searchParams.get("shared_collection") === "42" ? shared : {
        ...empty,
        collections: ["Chicago"],
        shared_collections: [{ collection_id: 42, name: "Chicago", owner_name: "Alex" }],
      } });
    }
    if (url.pathname === "/users/me/plans/collection-dates" && url.searchParams.get("shared_collection") === "42") {
      const { collection_name, start_date, end_date } = route.request().postDataJSON();
      return route.fulfill({ json: { ...shared, collection_details: [{ name: collection_name, start_date, end_date }] } });
    }
    if (url.pathname === "/users/me/plans/collections/Chicago/itinerary" && url.searchParams.get("shared_collection") === "42") {
      return route.fulfill({ json: { items: [], start_date: null, end_date: null, revision: "" } });
    }
    if (url.pathname === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (url.pathname === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (url.pathname === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Open plans" }).click();
  await page.getByRole("region", { name: "Shared with you" }).getByRole("button", { name: "Chicago Alex" }).click();
  await expect(page.getByRole("heading", { name: "Chicago" })).toBeVisible();
  await expect(page.getByRole("button", { name: 'Delete plan "Chicago"' })).toHaveCount(0);
  await page.getByRole("button", { name: "Set trip dates for this plan" }).click();
  await page.getByLabel("Start", { exact: true }).fill("2026-12-08");
  await page.getByLabel("End", { exact: true }).fill("2026-12-10");
  const saved = page.waitForResponse((response) => response.url().includes("collection-dates?shared_collection=42"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).ok()).toBeTruthy();
  await expect(page.getByRole("button", { name: /Trip dates/ })).toBeVisible();
  await page.getByRole("button", { name: "Open itinerary for Chicago" }).click();
  await expect(page.getByRole("dialog", { name: "Chicago itinerary" })).toBeVisible();
});

test("a plan owner can add and remove a friend as an editor", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One browser is sufficient for the editor controls");
  const user = {
    user_id: 1,
    name: "Alex",
    email: "alex@example.com",
    verified: true,
    completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"],
  };
  const editor = { user_id: 2, name: "Sam" };
  let editors: typeof editor[] = [];
  await page.addInitScript((cachedUser) => {
    window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser));
  }, user);
  await page.route("http://localhost:5001/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (url.pathname === "/users/me/plans") {
      return route.fulfill({ json: { saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], collections: ["Chicago"] } });
    }
    if (url.pathname === "/users/me/plans/share") return route.fulfill({ json: { share_token: null } });
    if (url.pathname === "/friendships") {
      return route.fulfill({ json: { incoming: [], outgoing: [], accepted: [{ requester_id: 1, addressee_id: 2, addressee_name: "Sam" }] } });
    }
    if (url.pathname === "/users/me/plans/collaborators") {
      const method = route.request().method();
      if (method !== "GET") {
        expect(route.request().postDataJSON()).toEqual({ collection_name: "Chicago", user_id: 2 });
        editors = method === "POST" ? [editor] : [];
      }
      return route.fulfill({ json: { editors } });
    }
    if (url.pathname === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (url.pathname === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (url.pathname === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Open plans" }).click();
  await page.getByTitle('Open "Chicago"').click();
  await page.getByRole("button", { name: 'Share "Chicago"' }).click();
  await page.getByRole("button", { name: "Manage editors" }).click();
  await page.getByRole("combobox", { name: "Friend to add" }).selectOption({ label: "Sam" });
  await page.getByRole("button", { name: "Add editor" }).click();
  const remove = page.getByRole("button", { name: "Remove Sam as editor" });
  await expect(remove).toBeVisible();
  await remove.click();
  await expect(remove).toHaveCount(0);
});

test("an editor can leave a shared plan", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop-chromium", "One browser is sufficient for leaving a plan");
  const user = { user_id: 2, name: "Sam", email: "sam@example.com", verified: true, completed_onboarding_tours: ["welcome"] };
  const empty = { saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], custom_items: [], journeys: [], collections: [] };
  let member = true;
  const personal = () => ({ ...empty, shared_collections: member ? [{ collection_id: 42, name: "Chicago", owner_name: "Alex" }] : [] });
  await page.addInitScript((cachedUser) => {
    window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser));
  }, user);
  await page.route("http://localhost:5001/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (url.pathname === "/users/me/plans/shared/42/membership" && route.request().method() === "DELETE") {
      member = false;
      return route.fulfill({ json: personal() });
    }
    if (url.pathname === "/users/me/plans") {
      return route.fulfill({ json: url.searchParams.get("shared_collection") === "42" ? { ...empty, collections: ["Chicago"] } : personal() });
    }
    if (url.pathname === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (url.pathname === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (url.pathname === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Open plans" }).click();
  await page.getByRole("region", { name: "Shared with you" }).getByRole("button", { name: "Chicago Alex" }).click();
  await page.getByRole("button", { name: 'Leave plan "Chicago"' }).click();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(page.getByRole("region", { name: "Shared with you" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Chicago" })).toHaveCount(0);
});
