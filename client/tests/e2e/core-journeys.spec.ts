import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("http://localhost:5001/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (path === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (path === "/trips") return route.fulfill({ json: { trips: [] } });
    if (path === "/me") return route.fulfill({ status: 401, json: { error: "unauthenticated" } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });
});

test("map renders without a framework error", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".leaflet-container")).toBeVisible();
  await expect(page.locator("[data-nextjs-dialog]")).toHaveCount(0);
});

test("search state is reflected in a shareable URL", async ({ page }, testInfo) => {
  await page.goto("/");
  if (testInfo.project.name.startsWith("mobile")) {
    await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: "Search" }).click();
  }
  const search = page.locator('input[placeholder^="Search trips"]:visible').first();
  await search.fill("Chicago");
  await expect(page).toHaveURL(/q=Chicago/);
});

test("mobile navigation opens search and protects trip creation", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("mobile"), "Mobile-only journey");
  await page.goto("/");
  const navigation = page.getByRole("navigation", { name: "Primary navigation" });
  await expect(navigation).toBeVisible();
  await navigation.getByRole("button", { name: "Search" }).click();
  await expect(page.getByPlaceholder("Search trips, activities, or places")).toBeVisible();
  await navigation.getByRole("button", { name: "Add trip" }).click();
  await expect(page.getByRole("dialog")).toContainText("Create an account to add trips");
});

test("signup and setup routes expose accessible primary forms", async ({ page }) => {
  await page.goto("/signup");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("input[type='email']")).toBeVisible();
  await page.goto("/setup?accountType=traveler");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("unfinished trip drafts survive navigation and reload", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "One browser is sufficient for persistence");
  const user = { user_id: 1, name: "Test Traveler", email: "test@example.com", verified: true, completed_onboarding_tours: [] };
  await page.addInitScript((cachedUser) => {
    window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser));
  }, user);
  await page.route("http://localhost:5001/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
  await page.goto("/trips");
  const title = page.getByLabel("Trip title");
  await title.fill("Weekend in Milwaukee");
  await expect(page.getByRole("status")).toContainText("Draft saved");
  await page.reload();
  await expect(page.getByLabel("Trip title")).toHaveValue("Weekend in Milwaukee");
  await expect(page.getByRole("status")).toContainText(/Draft (saved|restored)/);
});

test("trip query links open the requested trip for authenticated users", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "One browser is sufficient for deep links");
  const user = { user_id: 1, name: "Test Traveler", email: "test@example.com", verified: true, completed_onboarding_tours: [] };
  const trip = {
    trip_id: 50,
    thumbnail_url: "/placeholder-trip.svg",
    title: "Deep Link Trip",
    description: "Opened directly from a shared URL.",
    latitude: 18.4655,
    longitude: -66.1057,
    cost: 367,
    duration: "multiday trip",
    like_count: 0,
    date: "2026-10",
    visibility: "public",
    owner_user_id: 1,
    owner: { ...user, bio: null, college: null, profile_image_url: null, trips: null, initials: "TT" },
    collaborators: [],
    tags: [],
    lodgings: [],
    activities: [],
    comments: [],
  };
  await page.addInitScript((cachedUser) => {
    window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser));
  }, user);
  await page.route("http://localhost:5001/me", (route) => route.fulfill({ json: { authenticated: true, user } }));
  await page.route("http://localhost:5001/trips/50**", (route) => route.fulfill({ json: { trip } }));

  await page.goto("/?trip=50");
  await expect(page).toHaveURL(/trip=50/);
  await expect(page.getByRole("heading", { name: "Deep Link Trip" })).toBeVisible();
});

test("plans can calculate, save, map, and schedule a drive", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "One browser is sufficient for the drive flow");
  const user = { user_id: 1, name: "Test Traveler", email: "test@example.com", verified: true, completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"] };
  const customItems = [
    { custom_item_id: 11, title: "Hotel", address: "1 Main St", latitude: 41.88, longitude: -87.63, collection_name: "Chicago", item_type: "lodging" },
    { custom_item_id: 12, title: "Museum", address: "2 Lake St", latitude: 41.89, longitude: -87.62, collection_name: "Chicago", item_type: "activity" },
  ];
  const basePlans = { saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], custom_items: customItems, journeys: [], collections: ["Chicago"] };
  await page.addInitScript((cachedUser) => window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser)), user);
  await page.route("http://localhost:5001/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (url.pathname === "/users/me/plans/journeys" && route.request().method() === "POST") {
      const payload = route.request().postDataJSON();
      return route.fulfill({ json: { ...basePlans, journeys: [{ journey_id: 21, ...payload }] } });
    }
    if (url.pathname === "/users/me/plans/collections/Chicago/itinerary") {
      return route.fulfill({ json: { items: [], start_date: "2026-09-01", end_date: "2026-09-07" } });
    }
    if (url.pathname === "/users/me/plans") return route.fulfill({ json: basePlans });
    if (url.pathname === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (url.pathname === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (url.pathname === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });
  await page.route("**/api/routes", (route) => route.fulfill({ json: { distance_meters: 3218, duration_seconds: 900 } }));

  await page.goto("/");
  await page.getByRole("button", { name: "Open plans" }).click();
  await page.getByTitle('Open "Chicago"').click();
  await page.getByRole("button", { name: "Add travel" }).click();
  await page.getByRole("radio", { name: "Drive" }).click();
  await page.getByRole("group", { name: "From" }).getByRole("button", { name: "Hotel", exact: true }).click();
  await page.getByRole("group", { name: "To" }).getByRole("button", { name: "Museum", exact: true }).click();
  await page.getByRole("button", { name: "Add drive", exact: true }).click();

  await expect(page.getByText("Hotel → Museum")).toBeVisible();
  await expect(page.getByText("15 min · 2.0 mi")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Travel" })).toBeVisible();
  await expect(page.locator('path[stroke="#f97316"]')).toHaveCount(1);
  await expect(page.locator("[data-nextjs-dialog]")).toHaveCount(0);
});

test("travel form fits a narrow drawer, reads booking links, and dated travel lands on its day", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "Viewport is set explicitly below");
  await page.setViewportSize({ width: 360, height: 780 });
  const user = { user_id: 1, name: "Test Traveler", email: "test@example.com", verified: true, completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"] };
  const flight = {
    journey_id: 31, collection_name: "Chicago", mode: "flight", origin_label: "SFO", origin_code: "SFO", destination_label: "ORD", destination_code: "ORD",
    origin_address: null, origin_latitude: null, origin_longitude: null, destination_address: null, destination_latitude: null, destination_longitude: null,
    operator: "United", service_number: "UA100", depart_date: "2026-09-02", depart_time: "08:15", return_date: null, outbound_legs: [], return_legs: [],
    travelers: ["Sam"], price: null, price_minor: null, currency: null, link_url: "https://www.google.com/travel/flights?q=x", notes: null, distance_meters: null, duration_seconds: 14400,
  };
  const plans = { saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], custom_items: [], journeys: [flight], collections: ["Chicago"] };
  let savedItinerary: { items: Array<{ source_type: string; day_date: string; start_time: string }> } | null = null;
  await page.addInitScript((cachedUser) => window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser)), user);
  await page.route("http://localhost:5001/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/users/me/plans/collections/Chicago/itinerary") {
      if (route.request().method() === "PUT") {
        savedItinerary = route.request().postDataJSON();
        return route.fulfill({ json: { items: savedItinerary!.items.map((item, i) => ({ plan_itinerary_item_id: i + 1, position: i, ...item })), start_date: "2026-09-01", end_date: "2026-09-05" } });
      }
      return route.fulfill({ json: { items: [], start_date: "2026-09-03", end_date: "2026-09-05" } });
    }
    if (url.pathname === "/users/me/plans") return route.fulfill({ json: plans });
    if (url.pathname === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (url.pathname === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (url.pathname === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });
  await page.route("**/api/unfurl**", (route) => route.fulfill({ json: {} }));

  await page.goto("/");
  await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: "Plans" }).click();
  await page.getByTitle('Open "Chicago"').click();

  // Link chip names the site, and the traveller shows on the card.
  await expect(page.getByText("SFO → ORD")).toBeVisible();
  await expect(page.getByText("Sam", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Add travel" }).click();
  const form = page.getByRole("radiogroup", { name: "How are you travelling?" }).locator("..");
  const overflow = await form.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await page.getByLabel("Booking link").fill("https://www.amtrak.com/tickets?from=NYP&to=WAS&departureDate=2026-09-04");
  await expect(page.getByRole("radio", { name: "Train" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByText(/From Amtrak: NYP → WAS · 2026-09-04/)).toBeVisible();
  await expect(page.getByLabel("Departure date")).toHaveValue("2026-09-04");
  await page.getByRole("button", { name: "Cancel" }).click();

  // Opening the itinerary puts the dated flight on its booked day and widens the window to include it.
  await page.getByRole("button", { name: "Open itinerary for Chicago" }).click();
  await expect(page.getByText(/Placed SFO → ORD on its booked dates/)).toBeVisible();
  await expect.poll(() => savedItinerary?.items[0]).toMatchObject({ source_type: "journey", day_date: "2026-09-02", start_time: "08:15" });
  await expect(page.locator("[data-nextjs-dialog]")).toHaveCount(0);
});

test("travel added after the itinerary was opened is placed on its date", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "One browser is sufficient");
  const user = { user_id: 1, name: "Test Traveler", email: "test@example.com", verified: true, completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"] };
  const customItems = [
    { custom_item_id: 11, title: "Harbor", address: "1 Dock St", latitude: 41.88, longitude: -87.63, collection_name: "Chicago", item_type: "activity" },
    { custom_item_id: 12, title: "Island", address: "2 Shore Rd", latitude: 41.89, longitude: -87.62, collection_name: "Chicago", item_type: "activity" },
  ];
  const plans = { saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], custom_items: customItems, journeys: [] as unknown[], collections: ["Chicago"] };
  let saved: { items: Array<{ source_type: string; day_date: string }> } | null = null;
  await page.addInitScript((cachedUser) => window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser)), user);
  await page.route("http://localhost:5001/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/users/me/plans/journeys" && route.request().method() === "POST") {
      plans.journeys = [{ journey_id: 41, outbound_legs: [], return_legs: [], travelers: [], ...route.request().postDataJSON() }];
      return route.fulfill({ json: plans });
    }
    if (url.pathname === "/users/me/plans/collections/Chicago/itinerary") {
      if (route.request().method() === "PUT") {
        saved = route.request().postDataJSON();
        return route.fulfill({ json: { items: saved!.items.map((item, i) => ({ plan_itinerary_item_id: i + 1, position: i, ...item })), start_date: "2026-09-01", end_date: "2026-09-05" } });
      }
      return route.fulfill({ json: { items: [], start_date: "2026-09-01", end_date: "2026-09-05" } });
    }
    if (url.pathname === "/users/me/plans") return route.fulfill({ json: plans });
    if (url.pathname === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (url.pathname === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (url.pathname === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Open plans" }).click();
  await page.getByTitle('Open "Chicago"').click();
  await page.getByRole("button", { name: "Open itinerary for Chicago" }).click();
  await page.getByRole("button", { name: "Close itinerary panel" }).click();

  await page.getByRole("button", { name: "Add travel" }).click();
  await page.getByRole("radio", { name: "Ferry" }).click();
  await page.getByRole("group", { name: "From" }).getByRole("button", { name: "Harbor", exact: true }).click();
  await page.getByRole("group", { name: "To" }).getByRole("button", { name: "Island", exact: true }).click();
  await page.getByLabel("Departure date").fill("2026-09-07");
  await page.getByLabel("Departure time").fill("10:30");
  await page.getByRole("button", { name: "Add ferry", exact: true }).click();

  await page.getByRole("button", { name: "Open itinerary for Chicago" }).click();
  await expect(page.getByText(/Placed Harbor → Island on its booked dates/)).toBeVisible();
  // The ferry is after the old window, so the window stretches to include it.
  await expect.poll(() => saved?.items[0]).toMatchObject({ source_type: "journey", day_date: "2026-09-07" });
});
