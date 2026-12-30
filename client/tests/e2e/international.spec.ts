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
  await page.getByRole("button", { name: "Save changes", exact: true }).click();
  await expect(page).toHaveURL(/trip=501/);
  expect(saved).toMatchObject({ latitude: "35.68", longitude: "139.76", activities: [expect.objectContaining({ address })] });
  await expect(page.getByRole("heading", { name: "International journey" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "International journey" })).toBeVisible();
  await page.goto("/trips?edit=501");
  await expect(page.getByLabel("Trip title")).toHaveValue("International journey");
  await expect(page.getByPlaceholder("Search an address")).toHaveValue(address);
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

const stop = (source_id: number, title: string, address: string, description: string | null = null) => ({ source_type: "custom", source_id, title, address, description, latitude: 13.74, longitude: 100.49, cost: null, thumbnail_url: null, link_url: null });
const item = (id: number, day: string, title: string, start: string | null, end: string | null, extra = {}) => ({ plan_itinerary_item_id: id, position: id, day_date: day, end_day_date: day, title, schedule_type: "time", start_time: start, end_time: end, source_type: null, source_id: null, ...extra });
const thailandPlan = {
  owner_name: "Test Traveler", scope: "Thailand", groups: [{
    name: "Thailand",
    activities: [stop(1, "Wat Pho", "Chiang Mai, Thailand"), stop(2, "Wat Pho", "Sanam Chai Road, Bangkok, Thailand", "Bring a scarf")],
    lodgings: [stop(3, "Riverside Hotel", "Khlong San, Bangkok, Thailand")],
    journeys: [{ journey_id: 9, collection_name: "Thailand", mode: "train", origin_label: "Bangkok", origin_latitude: 13.74, origin_longitude: 100.52, destination_label: "Chiang Mai", destination_latitude: 18.78, destination_longitude: 99.02, operator: "State Railway", service_number: "9", depart_date: "2027-03-02", depart_time: "18:40", outbound_legs: [], return_legs: [], notes: "Lower berths", link_url: null, price: null, duration_seconds: null, distance_meters: null }],
    itinerary: { start_date: "2027-03-02", end_date: "2027-03-13", items: [
      item(1, "2027-03-02", "Riverside Hotel", null, null, { schedule_type: "night", end_day_date: null, source_type: "custom", source_id: 3 }),
      item(2, "2027-03-02", "Wat Pho", "10:00:00", "11:30:00", { source_type: "custom", source_id: 2 }),
      // Scheduled before the travel was renamed: the current name wins.
      item(3, "2027-03-02", "กรุงเทพมหานคร → เชียงใหม่", "18:40:00", "07:15:00", { end_day_date: "2027-03-03", source_type: "journey", source_id: 9 }),
      item(4, "2027-03-05", "Cooking class", "11:00:00", "14:00:00"),
      item(5, "2027-03-12", "Farewell dinner", "19:00:00", "21:00:00"),
    ] },
  }],
};

test.describe("shared date-line plan", () => {
  // One worker owns the API port for every test that needs a server-rendered plan.
  test.describe.configure({ mode: "serial" });
  test.skip(({ isMobile }) => isMobile, "The shared server fixture runs once on desktop");
  let server: Server;
  test.beforeAll(async () => {
    server = createServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      if (_req.url?.endsWith("/itinerary-test")) return res.end(JSON.stringify(thailandPlan));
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

  test("the shared page shows travel lines and links the map to the list", async ({ page }, testInfo) => {
    for (const [name, viewport] of [["phone", { width: 390, height: 760 }], ["desktop", { width: 1440, height: 900 }]] as const) {
      await page.setViewportSize(viewport);
      await page.goto("/shared-plan/itinerary-test");
      const map = page.locator(".leaflet-container");
      await expect(map.locator("path.leaflet-interactive")).toHaveCount(1);
      await expect(map.locator(".leaflet-marker-icon").first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
      await page.screenshot({ path: testInfo.outputPath(`shared-page-${name}.png`) });
    }
    // On desktop the map takes everything beside the list.
    expect(await page.locator(".leaflet-container").boundingBox()).toMatchObject({ x: 440, y: 0, width: 1000, height: 900 });

    const hotel = page.locator("#shared-item-0-stay-0");
    await hotel.click();
    const pin = page.locator('.leaflet-marker-icon[aria-label="Stay, Riverside Hotel"]');
    await expect(pin).toHaveAttribute("aria-current", "true");
    await hotel.click();
    await expect(page.locator('.leaflet-marker-icon[aria-current="true"]')).toHaveCount(0);

    const train = page.locator("#shared-item-journey-9");
    await train.click();
    await expect(train.getByText("Lower berths")).toBeVisible();
    await expect(train.getByRole("button", { name: /Edit|Delete/ })).toHaveCount(0);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: testInfo.outputPath("shared-page-open.png") });
  });

  for (const [name, viewport] of [["desktop", { width: 1280, height: 720 }], ["phone", { width: 390, height: 760 }]] as const) {
    test(`the read-only itinerary fills a ${name} screen and slides through the days`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.goto("/shared-plan/itinerary-test");
      await page.getByRole("button", { name: "Open itinerary for Thailand" }).click();
      const panel = page.getByRole("dialog", { name: "Thailand itinerary" });
      expect(await panel.boundingBox()).toMatchObject({ x: 0, y: 0, ...viewport });
      const first = panel.getByRole("region", { name: "Tuesday, March 2" });
      // Details come from the stop the item points at, not just any stop with that title.
      await expect(first.getByText("Sanam Chai Road, Bangkok, Thailand")).toBeVisible();
      await expect(first.getByText("Bring a scarf")).toBeVisible();
      await expect(first.getByText("Bangkok → Chiang Mai")).toBeVisible();
      await expect(panel.getByText("กรุงเทพ")).toHaveCount(0);
      await expect(first.locator("li").last()).toContainText("Riverside Hotel");
      await expect(panel.getByRole("region", { name: "Wednesday, March 3" })).toContainText("Until 7:15 AM");
      await expect(panel.locator("[data-shared-day]")).toHaveCount(12);
      await page.screenshot({ path: testInfo.outputPath(`shared-${name}.png`) });

      const slider = panel.getByRole("slider", { name: "Days in view" });
      await slider.press("End");
      await expect(panel.getByRole("region", { name: "Saturday, March 13" })).toBeInViewport();
      await slider.press("Home");
      await expect(slider).toHaveAttribute("aria-valuenow", "1");

      // The same trip by the hour, still read only; a block leads back to its details.
      await panel.getByRole("button", { name: "Hours", exact: true }).click();
      const block = panel.locator('[data-itinerary-day="2027-03-02"]').getByRole("button", { name: /Wat Pho/ });
      await expect(block).toBeVisible();
      await expect(panel.locator('[data-itinerary-day="2027-03-03"]').getByRole("button", { name: /Bangkok → Chiang Mai/ })).toContainText("→ 7:15a");
      await expect(panel.locator("input")).toHaveCount(0);
      await page.screenshot({ path: testInfo.outputPath(`shared-hours-${name}.png`) });
      await block.click();
      await expect(panel.getByRole("button", { name: "List", exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect(first.getByText("Bring a scarf")).toBeInViewport();
      await page.keyboard.press("Escape");
      await expect(panel).toHaveCount(0);
    });
  }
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
