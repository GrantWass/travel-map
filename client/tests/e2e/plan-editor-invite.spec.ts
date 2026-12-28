import { expect, test } from "@playwright/test";

for (const mode of ["sign in", "create an account"]) {
    test(`a copied editor invite opens Plans for recipients who ${mode}`, async ({ page }, testInfo) => {
        test.skip(testInfo.project.name !== "desktop-chromium", "One browser is sufficient for invite links");
        let token = "g".repeat(43);
        const owner = {
            user_id: 1,
            name: "Alex",
            email: "alex@example.com",
            verified: true,
            completed_onboarding_tours: ["welcome", "map", "explore", "owner-filter", "plans", "profile", "friends", "add-trip"],
        };
        const recipient = {
            ...owner, user_id: 2, name: "Sam", email: "sam@example.com",
            completed_onboarding_tours: mode === "sign in" ? owner.completed_onboarding_tours : [],
        };
        let user: typeof owner | null = owner;
        let joined = false;
        const emptyPlans = { saved_activity_ids: [], saved_lodging_ids: [], saved_items: [] };
        await page.route(/\/auth\/v1\/token\?grant_type=password/, (route) =>
            route.fulfill({ status: 400, json: { code: "invalid_credentials", message: "Use the test account's legacy sign-in" } }),
        );
        await page.route(/\/auth\/v1\/signup/, (route) => route.fulfill({ json: {
            access_token: "test-recipient-session", refresh_token: "test-refresh", expires_in: 3600,
            user: { id: "a04ffa90-83cc-4994-8186-585afd7acf1d", email: recipient.email, aud: "authenticated" },
        } }));
        await page.route("http://localhost:5001/**", (route) => {
            const path = new URL(route.request().url()).pathname;
            if (path === "/me") {
                return route.fulfill(user ? { json: { authenticated: true, user } } : { status: 401, json: { error: "unauthenticated" } });
            }
            if (path === "/create-user") {
                expect(route.request().postDataJSON()).toMatchObject({ name: recipient.name, email: recipient.email });
                user = recipient;
                return route.fulfill({ status: 201, json: { user_id: recipient.user_id } });
            }
            if (path === "/login") {
                expect(route.request().postDataJSON().email).toBe(recipient.email);
                user = recipient;
                return route.fulfill({ json: { user, auth_token: "test-recipient-session" } });
            }
            if (path === "/users/me/plans") {
                return route.fulfill({ json: {
                    ...emptyPlans,
                    collections: user?.user_id === 1 ? ["Chicago"] : [],
                    shared_collections: joined ? [{ collection_id: 42, name: "Chicago", owner_name: "Alex" }] : [],
                } });
            }
            if (path === "/users/me/plans/share") return route.fulfill({ json: { share_token: null } });
            if (path === "/users/me/plans/editor-invite") {
                if (route.request().method() === "POST") {
                    const request = route.request().postDataJSON();
                    expect(request.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
                    const reusable = request.previous_token === token;
                    if (request.replace) token = request.token;
                    return route.fulfill({ json: { pending: true, created: request.replace, reusable } });
                }
                return route.fulfill({ json: { pending: false } });
            }
            if (path === "/users/me/plans/editor-invite/accept") {
                expect(user?.user_id).toBe(2);
                expect(route.request().postDataJSON()).toEqual({ token });
                joined = true;
                return route.fulfill({ json: { joined: true } });
            }
            if (path === "/trips/deferred-ids") return route.fulfill({ json: { trip_ids: [] } });
            if (path === "/trips/children-batch") return route.fulfill({ json: { children: [] } });
            if (path === "/trips") return route.fulfill({ json: { trips: [] } });
            return route.fulfill({ status: 404, json: { error: "not found" } });
        });

        await page.goto("/");
        await page.getByRole("button", { name: "Open plans" }).click();
        await page.getByTitle('Open "Chicago"').click();
        await page.getByRole("button", { name: 'Share "Chicago"' }).click();
        await expect(page.getByText("Share view-only", { exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "Create view-only link" })).toBeVisible();
        await expect(page.getByText("Invite to edit", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Invite via link" }).click();
        await page.getByRole("button", { name: "Replace invite link" }).click();
        const link = await page.getByRole("textbox", { name: "Editor invite link" }).inputValue();
        expect(new URL(link).hash).toBe(`#${token}`);
        await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
        await page.getByRole("button", { name: "Copy invite link" }).click();
        await expect(page.getByRole("status").filter({ hasText: "Invite link copied." })).toBeVisible();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
        const share = page.getByRole("button", { name: 'Share "Chicago"' });
        await share.click();
        await share.click();
        await page.getByRole("button", { name: "Invite via link" }).click();
        await expect(page.getByRole("textbox", { name: "Editor invite link" })).toHaveValue(link);

        user = null;
        await page.goto(link);
        await expect(page.getByRole("link", { name: "Continue" })).toHaveAttribute("href", "/signup?next=%2Fplan-invite");
        await expect(page).toHaveURL(/\/plan-invite$/);
        await page.getByRole("link", { name: "Continue" }).click();
        await expect(page).toHaveURL(/\/signup\?next=%2Fplan-invite$/);

        if (mode === "sign in") {
            await page.getByRole("button", { name: "Sign in", exact: true }).click();
            await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
        } else {
            await page.getByLabel("Display name", { exact: true }).fill(recipient.name);
        }
        await page.getByLabel("Email", { exact: true }).fill(recipient.email);
        await page.getByLabel("Password", { exact: true }).fill("test-password");
        await page.locator("form").getByRole("button", { name: mode === "sign in" ? "Sign in" : "Create account", exact: true }).click();
        await expect(page.getByRole("button", { name: "Join plan" })).toBeVisible();
        await page.getByRole("button", { name: "Join plan" }).click();
        await expect(page.getByRole("region", { name: "Shared with you" })).toContainText("Chicago");
        await expect(page.getByRole("dialog", { name: "Find your next trip" })).toHaveCount(0);
    });
}
