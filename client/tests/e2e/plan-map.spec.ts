import { expect, test, type Page } from "@playwright/test";

const user = { user_id: 1, name: "Test Traveler", email: "test@example.com", verified: true, completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"] };
const plans = {
  saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], journeys: [], collections: ["Chicago"],
  custom_items: [
    { custom_item_id: 11, title: "Hotel", address: "1 Main St", latitude: 41.88, longitude: -87.63, collection_name: "Chicago", item_type: "lodging" },
    { custom_item_id: 12, title: "Rooftop bar", address: "1 Main St", latitude: 41.88, longitude: -87.63, collection_name: "Chicago", item_type: "activity" },
    { custom_item_id: 13, title: "Zoo", address: "9 Far Rd", latitude: 41.98, longitude: -87.83, collection_name: "Chicago", item_type: "activity" },
  ],
};

async function openChicago(page: Page) {
  await page.addInitScript((cachedUser) => window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser)), user);
  await page.route("http://localhost:5001/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (path === "/users/me/plans") return route.fulfill({ json: plans });
    if (path === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (path === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (path === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Open plans" }).click();
  await page.getByTitle('Open "Chicago"').click();
}

test.beforeEach(({}, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "The plan and the map are side by side on desktop");
});

test("stops group when zoomed out, sit side by side up close, and the map follows the open item", async ({ page }) => {
  await openChicago(page);
  const hotel = page.locator('.plan-stop-marker[aria-label="Stay, Hotel"]');
  const zoo = page.locator('.plan-stop-marker[aria-label="Activity, Zoo"]');
  const distanceFromCenter = async (marker: typeof zoo) => {
    const box = await marker.boundingBox();
    const area = (await page.locator(".leaflet-container").boundingBox())!;
    return box ? Math.hypot(box.x + box.width / 2 - area.x - area.width / 2, box.y + box.height / 2 - area.y - area.height / 2) : Infinity;
  };
  // The hotel and the bar share an address: one pin says so, and opens up on a click.
  const group = page.getByRole("button", { name: /^2 places: / });
  await expect(group).toBeVisible();
  await expect(hotel).toHaveCount(0);
  await page.waitForTimeout(1500); // the opening flight
  await group.click();
  await expect(hotel).toBeVisible();
  await expect(group).toHaveCount(0);
  const [a, b] = await page.evaluate(() => ["Stay, Hotel", "Activity, Rooftop bar"].map((label) => {
    const { x, y, width } = document.querySelector(`.plan-stop-marker[aria-label="${label}"]`)!.getBoundingClientRect();
    return { x, y, width };
  }));
  expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(Math.min(a.width, b.width));
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1);

  // The whole plan is framed without a button, opening an item centers it, closing goes back.
  await expect(page.getByRole("button", { name: "Center plan on map" })).toHaveCount(0);
  await page.getByText("Zoo", { exact: true }).click();
  await expect.poll(() => distanceFromCenter(zoo)).toBeLessThan(5);
  await page.getByText("Zoo", { exact: true }).click();
  await expect(group).toBeInViewport();
  await expect.poll(() => distanceFromCenter(zoo)).toBeGreaterThan(100);

});

test("a pin opens its card, even inside a collapsed plan", async ({ page }) => {
  await openChicago(page);
  const card = (title: string) => page.getByRole("button", { name: new RegExp(title) }).and(page.locator('[id^="plan-item-"]'));
  const bar = page.locator('.plan-stop-marker[aria-label="Activity, Rooftop bar"]');
  const group = page.getByRole("button", { name: /^2 places: / });
  await page.waitForTimeout(1500); // the opening flight
  await group.focus();
  await page.keyboard.press("Enter");
  await expect(bar).toBeVisible();
  await bar.click();
  await expect(card("Rooftop bar").getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(bar).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".leaflet-popup")).toHaveCount(0); // the card says it all

  // Moving to another pin swaps the highlight and the card; the keyboard works too.
  const hotel = page.locator('.plan-stop-marker[aria-label="Stay, Hotel"]');
  await hotel.focus();
  await page.keyboard.press("Enter");
  await expect(card("Hotel").getByRole("button", { name: "Edit" })).toBeVisible();
  await expect(card("Rooftop bar").getByRole("button", { name: "Edit" })).toHaveCount(0);
  await expect(bar).toHaveAttribute("aria-current", "false");

  await page.getByRole("button", { name: "Back to all plans" }).click();
  await page.getByRole("button", { name: "Collapse Chicago" }).click();
  await expect(card("Hotel")).toHaveCount(0);
  await page.waitForTimeout(1500);
  await group.click();
  await hotel.click();
  await expect(card("Hotel").getByRole("button", { name: "Edit" })).toBeInViewport();
});

test("comments load with the trip, and trips a few meters apart don't overlap", async ({ page }) => {
  const trip = (trip_id: number, title: string, latitude: number) => ({
    trip_id, title, latitude, longitude: -87.63, thumbnail_url: "/placeholder-trip.svg", description: null, cost: 0, duration: "day trip", like_count: 0, date: "2026-10", visibility: "public",
    owner_user_id: 1, owner: { ...user, initials: "TT" }, collaborators: [], tags: [], lodgings: [], comments: [],
    activities: [{ activity_id: trip_id, trip_id, title: "Pier", address: null, location: null, latitude, longitude: -87.63, thumbnail_url: null, description: null, cost: null }],
  });
  const trips = [trip(5, "Lake weekend", 41.88), trip(6, "Jazz weekend", 41.88005)];
  let comments = [{ comment_id: 1, trip_id: 5, user_id: 2, user_name: "Sam", body: "Go early", created_at: "2026-10-01T10:00:00Z" }];
  await page.addInitScript((cachedUser) => window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser)), user);
  await page.route("http://localhost:5001/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (path === "/users/me/likes") return route.fulfill({ json: { trip_ids: [5] } });
    if (path === "/trips/5/likes") return route.fulfill({ json: { trip_id: 5, like_count: route.request().method() === "DELETE" ? 0 : 1 } });
    if (path === "/trips/5/comments") return route.fulfill({ json: { comments } });
    if (path === "/trips/5") return route.fulfill({ json: { trip: trips[0] } });
    if (path === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (path === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (path === "/trips") return route.fulfill({ json: { trips } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });
  await page.goto("/?trip=5");
  await expect(page.getByText("Go early")).toBeVisible();
  await expect(page.getByRole("button", { name: "Refresh" })).toHaveCount(0);
  // A like from an earlier visit is remembered, so the next click takes it back.
  const unliked = page.waitForRequest((request) => request.url().endsWith("/trips/5/likes") && request.method() === "DELETE");
  await expect(page.locator("svg.lucide-heart.fill-current")).toBeVisible();
  await page.locator("button", { has: page.locator("svg.lucide-heart") }).click();
  await unliked;
  await expect(page.locator("svg.lucide-heart.fill-current")).toHaveCount(0);
  // Coming back to the tab picks up what is new.
  comments = [{ ...comments[0], comment_id: 2, body: "Bring a jacket" }, ...comments];
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("Bring a jacket")).toBeVisible();

  await expect(page.locator(".photo-marker")).toHaveCount(2);
  await expect(page.locator(".activity-marker")).toHaveCount(1);
  await page.waitForTimeout(1500);
  const boxes = await page.evaluate(() => [...document.querySelectorAll(".photo-marker, .activity-marker")].map((element) => {
    const { left, right } = element.getBoundingClientRect();
    return { left, right };
  }).sort((a, b) => a.left - b.left));
  expect(boxes[1].left).toBeGreaterThanOrEqual(boxes[0].right);
  expect(boxes[2].left).toBeGreaterThanOrEqual(boxes[1].right);
});

test("Enter fills in the top place, even before results arrive", async ({ page }) => {
  await page.route("**/api/places?**", async (route) => {
    const q = new URL(route.request().url()).searchParams.get("q");
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({ json: { places: [
      { label: `${q} first`, address: "1 First St", latitude: 41.9, longitude: -87.6 },
      { label: `${q} second`, address: "2 Second St", latitude: 41.8, longitude: -87.7 },
    ] } });
  });
  await openChicago(page);
  await page.getByRole("button", { name: "Add activity" }).click();
  await expect(page.getByRole("button", { name: "Stay", exact: true })).toHaveCount(0);
  const place = page.getByPlaceholder("Search for a place");

  await place.fill("Museum");
  await place.press("Enter");
  await expect(place).toHaveValue("Museum first");
  await expect(page.getByRole("button", { name: "Clear selected place" })).toBeVisible();

  // Typing again reopens the list; the arrow keys choose another result.
  await place.fill("Park");
  await expect(page.getByRole("button", { name: /Park second/ })).toBeVisible();
  await place.press("ArrowDown");
  await place.press("Enter");
  await expect(place).toHaveValue("Park second");
});
