import { expect, type Request } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { Har } from "har-format";
import { test, roundRobin } from "../lib/index";
import { findEntry } from "../lib/utils/serveFromHar";

const numbers = "tests/har/differentNumbers.har";
const url = "https://noam-gaash.co.il/";
const load = (): Har => JSON.parse(readFileSync(numbers, "utf8"));
const request = (path = "") => ({ method: () => "GET", url: () => url + path, headers: () => ({}) }) as Request;

test.use({ offline: true });

test("browser replay cycles through ties in file order and wraps", async ({ page, advancedRouteFromHAR }) => {
	await advancedRouteFromHAR(numbers, { matcher: roundRobin() });
	for (const expected of ["42", "1234", "5", "42"]) {
		const response = await page.goto(url);
		expect(await response?.text()).toBe(expected);
	}
});

test("default routing keeps choosing the first tie", async () => {
	const har = load();
	for (let i = 0; i < 2; i++) {
		expect(await findEntry(har, request())).toBe(har.log.entries[0]);
	}
});

test("rotation skips API entries and keeps each loaded HAR independent", async () => {
	const a = load();
	const b = load();
	a.log.entries[1]._apiRequest = true;
	const matcher = roundRobin();
	const next = async (har: Har) => (await matcher.findEntry(har, request())).response.content.text;
	expect(await next(a)).toBe("42");
	expect(await next(b)).toBe("42");
	expect(await next(a)).toBe("5");
	expect(await next(b)).toBe("1234");
	expect(await next(a)).toBe("42");
});

test("only tied winners rotate, with independent positions for overlapping groups", async () => {
	const har = load();
	const matcher = roundRobin(async (req, entry) => {
		if (req.url() === url + "a") return entry.response.content.text === "5" ? 0 : 1;
		if (req.url() === url + "b") return entry.response.content.text === "42" ? -1 : 0;
		return -1;
	});
	const next = (path: string) => matcher.findEntry(har, request(path));
	const [first, second, third] = har.log.entries;
	expect(await next("a")).toBe(first);
	expect(await next("b")).toBe(second);
	expect(await next("missing")).toBeNull();
	expect(await next("a")).toBe(second);
	expect(await next("b")).toBe(third);
});
