import { expect, type Page } from "@playwright/test";

/** The agent row's closed picker: "Agent: <agent> · <model> · <effort>" for screen readers. */
export const agentChip = (page: Page) =>
  page.getByRole("group", { name: "Agent" }).getByRole("button", { name: /^Agent: / });

/** Opens the picker's popover; resolves it once its entrance has finished. */
async function openPicker(page: Page) {
  await agentChip(page).click();
  const menu = page.getByRole("menu");
  // Opening the picker refreshes its options and can replace rows during the entrance.
  await expect(menu).toHaveCSS("opacity", "1");
  return menu;
}

/** Closes the popover: its choices keep it open, so they can change together. */
async function closePicker(page: Page) {
  await page.keyboard.press("Escape");
  await expect(agentChip(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("menu", { includeHidden: true })).toBeHidden();
}

/** The settings behind a value in the bar, and an agent's setup: their options open from a trigger. */
const folded = (group: string) => group === "Speed" || group === "Access level" || group.endsWith(" setup");

/**
 * Brings `group`'s options into the open popover. The groups are each agent by name (its
 * models, shown once its mark on the rail is picked), "Effort", and the folded ones:
 * "Speed", "Access level" and "<agent> setup", opened from the trigger that reads
 * "<group>: <value>".
 */
async function showGroup(page: Page, group: string) {
  const menu = page.getByRole("menu").first();
  const options = page.getByRole("group", { name: group, exact: true });
  if (folded(group)) {
    await menu.getByRole("menuitem", { name: new RegExp(`^${group}: `) }).click();
  } else if (group !== "Effort" && (await options.count()) === 0) {
    await menu
      .getByRole("group", { name: "Agents", exact: true })
      .getByRole("menuitemradio", { name: group, exact: true })
      .click();
  }
  await expect(options).toBeVisible();
  return options;
}

/**
 * Picks `option` in the picker's `group` and closes it again. Resolves once the pick shows:
 * checked in its column, or as the value on a folded group's trigger, which for an open
 * thread means the server stored it.
 */
export async function pickAgentOption(page: Page, group: string, option: string) {
  const menu = await openPicker(page);
  // A refresh that lands after the entrance can still replace the row under the
  // pointer; the locators find the new row on the next try.
  await expect(async () => {
    const item = (await showGroup(page, group)).getByRole("menuitemradio", { name: option, exact: true });
    await item.scrollIntoViewIfNeeded({ timeout: 2_000 });
    await expect(item).toBeInViewport({ timeout: 2_000 });
    await item.click({ timeout: 2_000 });
    if (!folded(group)) await expect(item).toHaveAttribute("aria-checked", "true", { timeout: 2_000 });
    else if (!group.endsWith(" setup"))
      // Its options close on the pick; the trigger then reads the new value.
      await expect(menu.getByRole("menuitem", { name: `${group}: ${option}`, exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await closePicker(page);
}

/** Opens the picker and checks which option each group has picked; `absent` groups are not offered. */
export async function expectAgentOptions(
  page: Page,
  picked: Readonly<Record<string, string>>,
  absent: readonly string[] = [],
) {
  const menu = await openPicker(page);
  for (const [group, option] of Object.entries(picked)) {
    await expect(
      (await showGroup(page, group)).getByRole("menuitemradio", { name: option, exact: true }),
    ).toHaveAttribute("aria-checked", "true");
    // A folded group's options cover the bar: close them before the next one.
    if (folded(group)) await page.keyboard.press("Escape");
  }
  for (const group of absent) {
    await expect(menu.getByRole("group", { name: group, exact: true })).toHaveCount(0);
    if (folded(group)) await expect(menu.getByRole("menuitem", { name: new RegExp(`^${group}: `) })).toHaveCount(0);
  }
  await closePicker(page);
}

/** Opens and closes the picker: the agents are asked for their `info` again. */
export async function lookAgain(page: Page) {
  await openPicker(page);
  await closePicker(page);
}
