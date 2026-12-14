import { expect, test, type Request } from "@playwright/test";
import type { Entry } from "har-format";
import { customMatcher, defaultMatcher } from "../lib";

const url = "https://shop.example/items";
const request = (text: string) =>
	({ method: () => "POST", url: () => url, headers: () => ({}), postData: () => text }) as Request;
const recorded = (text: string) =>
	({ request: { method: "POST", url, headers: [], postData: { text } } }) as unknown as Entry;

const matchers = [
	["default", defaultMatcher],
	["custom", customMatcher()],
] as const;

for (const [name, matcher] of matchers) {
	test(name + " matcher accepts identical form and text POST bodies", async () => {
		for (const body of ["item=1&sort=asc", "hello world"]) {
			expect(await matcher(request(body), recorded(body))).toBeGreaterThanOrEqual(0);
			expect(await matcher(request(body), recorded(body + "2"))).toBe(-1);
		}
	});

	test(name + " matcher still compares JSON and rejects a string with missing quotes", async () => {
		expect(await matcher(request("[1, 2]"), recorded("[1,2]"))).toBeGreaterThanOrEqual(0);
		expect(await matcher(request("[1, 2]"), recorded("[1,3]"))).toBe(-1);
		expect(await matcher(request(JSON.stringify("hello")), recorded("hello"))).toBe(-1);
	});
}
