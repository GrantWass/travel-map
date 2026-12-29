import { expect, test, type Page } from "@playwright/test";

type Item = { day_date: string; title: string; start_time: string | null; end_time?: string | null; end_day_date?: string | null };

async function openItinerary(page: Page, start: string, end: string, travel?: { journeys: unknown[]; items: unknown[] }) {
  const user = { user_id: 1, name: "Test Traveler", verified: true, completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"] };
  const place = { latitude: 13.74, longitude: 100.49, collection_name: "Thailand" };
  const plans = {
    saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], journeys: travel?.journeys ?? [], collections: ["Thailand"],
    custom_items: [
      { ...place, custom_item_id: 1, title: "Wat Pho", address: "Bangkok, Thailand", item_type: "activity" },
      { ...place, custom_item_id: 2, title: "Riverside Hotel", address: "Bangkok, Thailand", item_type: "lodging" },
      { ...place, custom_item_id: 3, title: "Night market", address: "Chiang Mai, Thailand", item_type: "activity" },
    ],
  };
  const timed = (id: number, day: string, title: string, from: string, to: string) => ({ plan_itinerary_item_id: id, position: id, day_date: day, end_day_date: day, title, source_type: null, source_id: null, schedule_type: "time", start_time: from, end_time: to });
  let items: unknown[] = travel?.items ?? [
    timed(1, start, "Lunch by the river", "12:00", "13:30"),
    timed(2, start, "Cooking class", "15:00", "18:00"),
    { plan_itinerary_item_id: 3, position: 3, day_date: start, end_day_date: null, title: "Riverside Hotel", source_type: "custom", source_id: 2, schedule_type: "night", start_time: null, end_time: null },
  ];
  const saved: { items: Item[]; fail?: boolean } = { items: [] };
  await page.addInitScript((cached) => window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cached)), user);
  await page.route("http://localhost:5001/**", (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (url.pathname === "/users/me/plans/collections/Thailand/itinerary") {
      if (route.request().method() === "PUT") {
        if (saved.fail) return route.fulfill({ status: 500, json: { error: "Something went wrong." } });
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

test("edited times save themselves and survive a refresh", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "One browser is sufficient");
  const saved = await openItinerary(page, "2027-03-02", "2027-03-05");
  const lunch = () => saved.items.find((item) => item.title === "Lunch by the river");
  const reopen = async () => {
    await page.reload();
    await page.getByRole("button", { name: "Open plans" }).click();
    await page.getByTitle('Open "Thailand"').click();
    await page.getByRole("button", { name: "Open itinerary for Thailand" }).click();
    await page.locator("[data-itinerary-day]").getByRole("button", { name: /Lunch by the river/ }).first().click();
  };
  await page.locator("[data-itinerary-day]").getByRole("button", { name: /Lunch by the river/ }).first().click();

  // Moving the start keeps the length.
  await page.getByLabel("Activity start time").fill("20:00");
  await expect(page.getByLabel("Activity end time")).toHaveValue("21:30");
  // An end earlier on the clock is the next morning, and the editor stays open while it saves.
  await page.getByLabel("Activity end time").fill("06:15");
  await expect.poll(lunch).toMatchObject({ start_time: "20:00", end_time: "06:15", end_day_date: "2027-03-03" });
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Activity end date")).toHaveValue("2027-03-03");
  await reopen();
  await expect(page.getByLabel("Activity start time")).toHaveValue("20:00");
  await expect(page.getByLabel("Activity end time")).toHaveValue("06:15");

  // Closing straight after an edit still saves it.
  await page.getByLabel("Activity start time").fill("19:00");
  await page.getByRole("button", { name: "Close itinerary panel" }).click();
  await expect.poll(lunch).toMatchObject({ start_time: "19:00" });

  // A failed save says so, keeps the edit, and can be retried.
  await reopen();
  saved.fail = true;
  await page.getByLabel("Activity start time").fill("18:00");
  await expect(page.getByRole("alert").filter({ hasText: "aren't saved" })).toBeVisible();
  await expect(page.getByLabel("Activity start time")).toHaveValue("18:00");
  saved.fail = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect.poll(lunch).toMatchObject({ start_time: "18:00" });
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
});

test("opening an itinerary keeps the times saved for booked travel", async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.startsWith("desktop"), "One browser is sufficient");
  const saved = await openItinerary(page, "2027-03-02", "2027-03-05", {
    journeys: [{ journey_id: 7, collection_name: "Thailand", mode: "bus", origin_label: "Bangkok", destination_label: "Chiang Mai", depart_date: "2027-03-03", depart_time: "13:00", outbound_legs: [], return_legs: [] }],
    items: [{ plan_itinerary_item_id: 1, position: 0, day_date: "2027-03-03", end_day_date: "2027-03-03", title: "Bangkok → Chiang Mai", source_type: "journey", source_id: 7, schedule_type: "time", start_time: "13:00", end_time: "19:30" }],
  });
  await page.locator("[data-itinerary-day]").getByRole("button", { name: /Bangkok → Chiang Mai/ }).first().click();
  await expect(page.getByLabel("Activity end time")).toHaveValue("19:30");
  await page.waitForTimeout(1500);
  await expect(page.getByText(/Placed Bangkok/)).toHaveCount(0);
  expect(saved.items).toEqual([]); // nothing was written just by looking
});

test("the editor switches to a read-only list and back without losing its place", async ({ page }, testInfo) => {
  await openItinerary(page, "2027-03-02", "2027-04-02");
  const panel = page.getByRole("dialog", { name: "Thailand itinerary" });
  const hours = panel.getByRole("button", { name: "Hours", exact: true });
  const list = panel.getByRole("button", { name: "List", exact: true });
  await expect(hours).toHaveAttribute("aria-pressed", "true");
  await list.click();
  const first = panel.getByRole("region", { name: "Tuesday, March 2", exact: true });
  await expect(first).toContainText("Lunch by the river");
  await expect(first).toContainText("12:00 – 1:30 PM");
  await expect(first).toContainText("Bangkok, Thailand"); // the stay's address, from the plan
  await expect(panel.getByLabel("New itinerary item")).toHaveCount(0);
  await expect(panel.getByLabel("Itinerary start date")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("list.png") });

  // Slide to the end; the hours open there too.
  await panel.getByRole("slider", { name: "Days in view" }).press("End");
  await expect(panel.getByRole("region", { name: "Friday, April 2" })).toBeInViewport();
  // Settled, the first day showing in the list is the one the hours open on.
  await expect.poll(() => panel.getByTestId("shared-itinerary-days").evaluate((el) => Math.min(el.scrollWidth - el.clientWidth - el.scrollLeft, 1) + Math.min(el.scrollHeight - el.clientHeight - el.scrollTop, 1))).toBeLessThan(1);
  const firstListed = Number(await panel.getByRole("slider", { name: "Days in view" }).getAttribute("aria-valuenow"));
  expect(firstListed).toBeGreaterThan(20);
  await hours.click();
  await expect(panel.locator("[data-itinerary-day]").nth(firstListed - 1)).toBeInViewport();
  await panel.getByRole("slider", { name: "Days in view" }).press("Home");
  await expect(panel.locator('[data-itinerary-day="2027-03-02"]')).toBeInViewport();
  await panel.locator('[data-itinerary-day="2027-03-02"]').getByRole("button", { name: /Lunch by the river/ }).first().click();
  await expect(panel.getByLabel("Activity start time")).toHaveValue("12:00");
});
