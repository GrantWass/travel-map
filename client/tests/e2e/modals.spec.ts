import { expect, test, type Page } from "@playwright/test";

const user = { user_id: 1, name: "Test Traveler", email: "test@example.com", verified: true, completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "save-places", "profile", "friends", "add-trip"] };
const plans = { saved_activity_ids: [], saved_lodging_ids: [], saved_items: [], custom_items: [], journeys: [], collections: ["Chicago"] };

async function openMap(page: Page) {
  const requests = [{ id: 7, status: "pending", requester_id: 3, requester_name: "Sam Lee", addressee_id: 1, addressee_name: user.name }];
  const accepted = [{ id: 8, status: "accepted", requester_id: 1, requester_name: user.name, addressee_id: 2, addressee_name: "Alex Kim" }];
  await page.addInitScript((cachedUser) => window.localStorage.setItem("travel-map.session-user.v1", JSON.stringify(cachedUser)), user);
  await page.route("http://localhost:5001/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/me") return route.fulfill({ json: { authenticated: true, user } });
    if (path === "/users/me/plans") return route.fulfill({ json: plans });
    if (path === "/users/search") return route.fulfill({ json: { users: [{ user_id: 2, name: "Alex Kim" }, { user_id: 9, name: "Alexa Jones" }] } });
    if (path === "/users/2") return route.fulfill({ json: { user: { ...user, user_id: 2, name: "Alex Kim" }, trips: [] } });
    if (/friend/.test(path)) {
      if (route.request().method() !== "GET") requests.length = 0;
      return route.fulfill({ json: { incoming: requests, outgoing: [], accepted } });
    }
    if (path === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
    if (path === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
    if (path === "/trips") return route.fulfill({ json: { trips: [] } });
    return route.fulfill({ status: 404, json: { error: "not found" } });
  });
  await page.goto("/");
}

const open = (page: Page, mobile: boolean, name: "Friends" | "Plans") => mobile
  ? page.getByRole("navigation", { name: "Primary navigation" }).getByRole("button", { name }).click()
  : page.getByRole("button", { name: `Open ${name.toLowerCase()}` }).click();

test("friends: search keeps focus, requests can be declined, and Escape closes one layer at a time", async ({ page, isMobile }) => {
  await openMap(page);
  await open(page, isMobile, "Friends");
  const friends = page.getByRole("dialog", { name: "Friends", exact: true });
  await friends.getByRole("button", { name: "Decline" }).click();
  await expect(friends.getByText("Sam Lee")).toHaveCount(0);

  const search = friends.getByRole("searchbox", { name: "Find people by name" });
  await search.pressSequentially("Alex", { delay: 60 });
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Alex");
  await expect(friends.getByRole("button", { name: "Add", exact: true })).toHaveCount(1); // Alex Kim is a friend already

  await friends.getByRole("button", { name: /Alex Kim/ }).click();
  const profile = page.getByRole("dialog", { name: "Alex Kim" });
  await expect(profile).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(profile).toHaveCount(0);
  await expect(friends).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(friends).toHaveCount(0);
});

test("a confirmation covers the whole screen and keeps focus inside", async ({ page, isMobile }) => {
  await openMap(page);
  await open(page, isMobile, "Plans");
  await page.getByTitle('Open "Chicago"').click();
  const remove = page.getByRole("button", { name: 'Delete plan "Chicago"' });
  await remove.click();
  const dialog = page.getByRole("alertdialog", { name: "Delete plan?" });
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Delete" })).toBeFocused();
  // Nothing behind it, like the phone navigation, can be tapped.
  const size = page.viewportSize()!;
  await page.mouse.click(size.width / 2, size.height - 40);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Chicago" })).toBeVisible();
  await expect(remove).toBeFocused();
});
