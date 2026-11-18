import { expect, test } from "@playwright/test";
import { createServer, type Server } from "node:http";

const address = "〒100-0001 東京都千代田区千代田1-1, 日本";
const user = { user_id: 1, name: "Test Traveler", email: "test@example.com", verified: true, completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"] };
const initialTrip = {
  trip_id: 501, title: "International journey", thumbnail_url: "/placeholder-trip.svg", description: "Across the Pacific", latitude: -17, longitude: 179,
  cost: 0, duration: "multiday trip", like_count: 0, date: "2026-10", visibility: "public", owner_user_id: 1,
  owner: { ...user, bio: null, college: null, profile_image_url: null, trips: null, initials: "TT" }, collaborators: [], tags: [], lodgings: [], comments: [],
  activities: [{ activity_id: 1, trip_id: 501, title: "Tokyo stop", address, location: address, latitude: 35.68, longitude: 139.76, thumbnail_url: null, description: null, cost: null }],
};

test("international search, save, reload and map deep link preserve the address", async ({ page }) => {
  let trip = structuredClone(initialTrip);
  let saved: Record<string, unknown> | undefined;
  await page.addInitScript((cachedUser) => localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser)), user);
  await page.route("http://localhost:5001/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (path === "/trips/501") {
      if (route.request().method() === "PUT" || route.request().method() === "PATCH") {
        saved = route.request().postDataJSON();
        trip = { ...trip, ...saved, latitude: Number(saved!.latitude), longitude: Number(saved!.longitude) } as typeof trip;
      }
      return route.fulfill({ json: { trip } });
    }
    if (path === "/trips") return route.fulfill({ json: { trips: [] } });
    if (path === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (path === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/places?**", route => route.fulfill({ json: { places: [{ label: "Tokyo, 日本", address: "Tokyo, 日本", latitude: 35.68, longitude: 139.76 }] } }));
  await page.goto("/trips?edit=501");
  await expect(page.getByLabel("Trip title")).toHaveValue("International journey");
  const location = page.getByPlaceholder("Where did you go?");
  await location.fill("Tokyo");
  await page.getByRole("button", { name: "Tokyo, 日本", exact: true }).click();
  await page.getByRole("button", { name: "Save Changes", exact: true }).click();
  await expect(page).toHaveURL(/trip=501/);
  expect(saved).toMatchObject({ latitude: "35.68", longitude: "139.76", activities: [expect.objectContaining({ address })] });
  await expect(page.getByRole("heading", { name: "International journey" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "International journey" })).toBeVisible();
  await page.goto("/trips?edit=501");
  await expect(page.getByLabel("Trip title")).toHaveValue("International journey");
  await expect(page.getByText(address, { exact: true }).first()).toBeVisible();
});

test("first visit stays in the US; a date-line session loads both hemispheres", async ({ page }) => {
  const queries: URL[] = [];
  await page.route("http://localhost:5001/**", route => {
    const url = new URL(route.request().url());
    if (url.pathname === "/trips") { queries.push(url); return route.fulfill({ json: { trips: [] } }); }
    if (url.pathname === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    return route.fulfill({ status: 401, json: {} });
  });
  await page.goto("/");
  await expect.poll(() => queries.length).toBeGreaterThan(0);
  expect(Number(queries[0].searchParams.get("max_lng"))).toBeLessThan(0);
  await page.evaluate(() => sessionStorage.setItem("travel-map:view:v1", JSON.stringify({ lat: -17, lng: 180, zoom: 5 })));
  queries.length = 0;
  await page.reload();
  await expect.poll(() => queries.length).toBeGreaterThan(0);
  const query = queries[0].searchParams;
  expect(Number(query.get("min_lng"))).toBeGreaterThan(Number(query.get("max_lng")));
  await expect(page.locator("[data-nextjs-dialog]")).toHaveCount(0);
});

test.describe("shared date-line plan", () => {
  test.skip(({ isMobile }) => isMobile, "The shared server fixture runs once on desktop");
  let server: Server;
  test.beforeAll(async () => {
    server = createServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ owner_name: "Test Traveler", scope: "Pacific journey", groups: [{ name: "Pacific", lodgings: [], activities: [
        { title: "Fiji", address: "Suva, Fiji", latitude: -17, longitude: 179, cost: null, thumbnail_url: null },
        { title: "Samoa", address: "Apia, Samoa", latitude: -14, longitude: -171, cost: null, thumbnail_url: null },
      ] }] }));
    });
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(5001, "127.0.0.1", resolve); });
  });
  test.afterAll(async () => { if (server) await new Promise<void>(resolve => server.close(() => resolve())); });
  test("both stops fit together and retain full addresses", async ({ page }) => {
    await page.goto("/shared-plan/international-test");
    await expect(page.getByRole("heading", { name: "Pacific journey" })).toBeVisible();
    await expect(page.getByText("Suva, Fiji", { exact: true })).toBeVisible();
    await expect(page.getByText("Apia, Samoa", { exact: true })).toBeVisible();
    const map = page.locator(".leaflet-container");
    await expect(map.locator(".leaflet-marker-icon")).toHaveCount(2);
    const mapBox = (await map.boundingBox())!;
    for (const marker of await map.locator(".leaflet-marker-icon").all()) {
      const box = (await marker.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(mapBox.x - box.width);
      expect(box.x + box.width).toBeLessThanOrEqual(mapBox.x + mapBox.width + box.width);
    }
    // A global fit would leave the stops almost a world apart; a Pacific fit uses regional tiles.
    const src = await map.locator("img.leaflet-tile").first().getAttribute("src");
    expect(Number(src?.match(/voyager\/(\d+)\//)?.[1])).toBeGreaterThanOrEqual(4);
  });
});

test("a date-line trip keeps its main and detail markers in the fitted viewport", async ({ page }) => {
  const trip = { ...initialTrip, activities: [{ ...initialTrip.activities[0], title: "Samoa stop", latitude: -14, longitude: -171 }] };
  await page.addInitScript(cachedUser => localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser)), user);
  await page.route("http://localhost:5001/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (path === "/trips/501") return route.fulfill({ json: { trip } });
    if (path === "/trips") return route.fulfill({ json: { trips: [] } });
    if (path === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (path === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    return route.fulfill({ json: {} });
  });
  await page.goto("/?trip=501");
  await expect(page.getByRole("heading", { name: "International journey" })).toBeVisible();
  await expect.poll(async () => page.evaluate(() => {
    const view = JSON.parse(sessionStorage.getItem("travel-map:view:v1") || '{}');
    return Math.abs(view.lng);
  })).toBeGreaterThan(170);
  const map = page.locator(".leaflet-container");
  await expect(map.locator(".leaflet-marker-icon")).toHaveCount(2);
  await expect.poll(async () => {
    const mapBox = (await map.boundingBox())!;
    const markers = await map.locator(".leaflet-marker-icon").all();
    return (await Promise.all(markers.map(async marker => {
      const box = (await marker.boundingBox())!;
      return box.x >= mapBox.x - box.width && box.x <= mapBox.x + mapBox.width;
    }))).every(Boolean);
  }).toBe(true);
});
