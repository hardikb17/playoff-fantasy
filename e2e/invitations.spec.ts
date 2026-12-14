import { test, expect } from "@playwright/test";

const link = "/auth/invite/confirm?type=invite&token_hash=synthetic_for_browser_test_only";
const league = "/leagues/10000000-0000-4000-8000-000000000001";

test("synthetic identity and providers: strict-origin confirm, explicit claim and commissioner actions", async ({ page, context }) => {
  const response = await page.goto(link);
  expect(response?.headers()["referrer-policy"]).toBe("strict-origin");
  expect(response?.headers()["cache-control"]).toContain("no-store");
  expect((await context.cookies()).filter(c => c.name.startsWith("sb-"))).toHaveLength(0);
  const request = page.waitForRequest(req => req.method()==="POST" && req.url().endsWith("/auth/invite/confirm"));
  await page.getByText("Continue", {exact:true}).click();
  expect((await request).headers().origin).toBe("http://127.0.0.1:39821");
  await expect(page).toHaveURL(/\/account$/, { timeout:30000 });
  await expect(page.getByText("Synthetic league")).toBeVisible();
  await page.goto(link);
  await page.getByText("Continue", {exact:true}).click();
  await expect(page.getByText(/already signed in/)).toBeVisible();
  await page.getByRole("button",{name:"Accept invitation"}).click();
  await expect(page.getByText(/Membership recorded/)).toBeVisible();
  await expect(page.getByText(/No pending invitations/)).toBeVisible();
  await page.goto(league);
  for (const address of ["new@example.invalid","existing@example.invalid"]) {
    await page.getByLabel("Manager name").fill("Morgan");
    await page.getByLabel("Email address").fill(address);
    await page.getByRole("button",{name:"Invite member"}).click();
    await expect(page.getByText(address)).toBeVisible();
    await expect(page.getByText(/Email accepted/).first()).toBeVisible();
    await expect(page.getByRole("button",{name:/Resend in/})).toBeDisabled();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button",{name:"Revoke"}).click();
    await expect(page.getByText("revoked",{exact:true})).toBeVisible();
  }
  await page.getByLabel("Manager name").fill("Riley");
  await page.getByLabel("Email address").fill("interrupted@example.invalid");
  await page.getByRole("button",{name:"Invite member"}).click();
  await expect(page.getByText(/Delivery uncertain/).first()).toBeVisible();
  await page.getByRole("button",{name:"Resend",exact:true}).click();
  await expect(page.getByText(/Email accepted/).first()).toBeVisible();
});

test("cross-origin writes fail closed",async ({ request })=>{
  for (const path of ["/auth/invite/confirm","/invitations"]) {
    const response = await request.post(path,{headers:{Origin:"https://other.invalid"},form:{type:"invite"}});
    expect(response.status()).toBe(403);
  }
});
