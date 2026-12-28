import { expect, test, type Page } from "@playwright/test";

type Item = { day_date: string; title: string; start_time: string | null };

async function openItinerary(page: Page, start: string, end: string) {
  const user = { user_id: 1, name: "Test Traveler", verified: true, completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"] };
  const place = { latitude: 13.74, longitude: 100.49, collection_name: "Thailand" };
  const plans = {
    saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], journeys: [], collections: ["Thailand"],
    custom_items: [
      { ...place, custom_item_id: 1, title: "Wat Pho", address: "Bangkok, Thailand", item_type: "activity" },
      { ...place, custom_item_id: 2, title: "Riverside Hotel", address: "Bangkok, Thailand", item_type: "lodging" },
      { ...place, custom_item_id: 3, title: "Night market", address: "Chiang Mai, Thailand", item_type: "activity" },
    ],
  };
  const timed = (id: number, day: string, title: string, from: string, to: string) => ({ plan_itinerary_item_id: id, position: id, day_date: day, end_day_date: day, title, source_type: null, source_id: null, schedule_type: "time", start_time: from, end_time: to });
  let items: unknown[] = [
    timed(1, start, "Lunch by the river", "12:00", "13:30"),
    timed(2, start, "Cooking class", "15:00", "18:00"),
    { plan_itinerary_item_id: 3, position: 3, day_date: start, end_day_date: null, title: "Riverside Hotel", source_type: "custom", source_id: 2, schedule_type: "night", start_time: null, end_time: null },
  ];
  const saved: { items: Item[] } = { items: [] };
  await page.addInitScript((cached) => window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cached)), user);
  await page.route("http://localhost:5001/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (url.pathname === "/users/me/plans/collections/Thailand/itinerary") {
      if (route.request().method() === "PUT") {
        saved.items = route.request().postDataJSON().items;
        items = saved.items.map((item, index) => ({ plan_itinerary_item_id: index + 1, position: index, ...item }));
      }
      return route.fulfill({ json: { items, start_date: start, end_date: end } });
    }
    if (url.pathname === "/users/me/plans") return route.fulfill({ json: plans });
    if (url.pathname === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (url.pathname === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (url.pathname === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });
  await page.goto("/");
  const mobile = (page.viewportSize()?.width ?? 0) < 768;
  if (mobile) await page.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name: "Plans" }).click();
  else await page.getByRole("button", { name: "Open plans" }).click();
  await page.getByTitle('Open "Thailand"').click();
  await page.getByRole("button", { name: "Open itinerary for Thailand" }).click();
  await expect(page.getByTestId("itinerary-timeline")).toBeVisible();
  return saved;
}

test("the itinerary fills the screen and shows only the trip's days", async ({ page }) => {
  await openItinerary(page, "2027-03-02", "2027-03-05");
  const panel = page.getByRole("dialog", { name: "Thailand itinerary" });
  expect(await panel.boundingBox()).toMatchObject({ x: 0, y: 0, width: page.viewportSize()!.width, height: page.viewportSize()!.height });
  await expect(page.locator("[data-itinerary-day]")).toHaveCount(4);
  await page.screenshot({ path: test.info().outputPath("short.png") });
});

test("a window slides along a long trip", async ({ page }, testInfo) => {
  const saved = await openItinerary(page, "2027-03-02", "2027-04-02");
  await expect(page.locator("[data-itinerary-day]")).toHaveCount(32);
  const window = page.getByRole("slider", { name: "Days in view" });
  await expect(window).toHaveAttribute("aria-valuenow", "1");
  await page.screenshot({ path: testInfo.outputPath("long.png") });

  // One day at a time from the keyboard, and what you add follows the days in view.
  await window.press("ArrowRight");
  await expect(window).toHaveAttribute("aria-valuenow", "2");
  await expect(page.locator('[data-itinerary-day="2027-03-02"]')).not.toBeInViewport({ ratio: 0.5 });
  await expect(page.getByText(/Add to Wed, Mar 3/).filter({ visible: true })).toBeVisible();

  // Drag it: the timeline keeps up, a day at a time.
  const track = (await page.getByTestId("trip-day-track").boundingBox())!;
  const held = (await window.boundingBox())!;
  const y = held.y + held.height / 2;
  await page.mouse.move(held.x + held.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(held.x + held.width / 2 + (track.width / 32) * 7, y, { steps: 8 });
  await page.mouse.up();
  await expect(window).toHaveAttribute("aria-valuenow", "9");
  const day = page.locator('[data-itinerary-day="2027-03-10"]');
  await expect(day).toBeInViewport();
  await day.click({ position: { x: 40, y: 200 } });
  await page.getByLabel("New itinerary item").fill("Boat trip");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(day.getByText("Boat trip")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("slid.png") });
  await page.getByRole("button", { name: "Save itinerary" }).click();
  await expect.poll(() => saved.items.map((item) => item.day_date + item.title)).toContain("2027-03-10Boat trip");

  // Pressing the far end of the strip goes there.
  await page.mouse.click(track.x + track.width - 3, y);
  await expect(page.locator('[data-itinerary-day="2027-04-02"]')).toBeInViewport();
});

test("blocks can be edited and dragged to another day", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "Pointer drag");
  await openItinerary(page, "2027-03-02", "2027-03-05");
  const block = page.locator("[data-itinerary-day]").getByRole("button", { name: /Lunch by the river/ }).first();
  await block.click();
  await expect(page.getByLabel("Activity start time")).toHaveValue("12:00");
  await page.screenshot({ path: testInfo.outputPath("edit.png") });
  const from = (await block.boundingBox())!;
  const target = (await page.locator('[data-itinerary-day="2027-03-04"]').boundingBox())!;
  await page.mouse.move(from.x + 30, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(target.x + 30, from.y + 20, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByLabel("Activity start date")).toHaveValue("2027-03-04");
  await expect(page.getByLabel("Activity start time")).toHaveValue("12:00");
  // A half-typed year must not hang the page.
  await page.getByLabel("Itinerary start date").fill("0002-03-02");
  await expect(page.getByRole("alert").filter({ hasText: "two years" })).toBeVisible();
});

test("quiet overnight hours fold away and open when something lands in them", async ({ page }, testInfo) => {
  await openItinerary(page, "2027-03-02", "2027-03-05");
  const day = page.locator('[data-itinerary-day="2027-03-02"]');
  const folded = (await day.boundingBox())!.height;
  await page.getByRole("button", { name: "Show quiet hours 12a–6a" }).click();
  await expect(page.getByText("3 AM", { exact: true })).toBeVisible();
  expect((await day.boundingBox())!.height).toBeGreaterThan(folded + 100);
  await page.screenshot({ path: testInfo.outputPath("night-open.png") });
  await page.getByRole("button", { name: "Fold away quiet hours 12a–6a" }).click();
  await expect(page.getByText("3 AM", { exact: true })).toHaveCount(0);

  // A 4:30 start needs its hour; the rest of the night stays folded.
  await day.getByRole("button", { name: /Lunch by the river/ }).first().click();
  await page.getByLabel("Activity start time").fill("04:30");
  await expect(page.getByRole("button", { name: "Show quiet hours 12a–4a" })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("night-used.png") });
});
