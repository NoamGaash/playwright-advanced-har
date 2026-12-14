import { Content, Har } from "har-format";
import { type Matcher, defaultMatcher } from "..";
import { type Page, type Request, type Route, test } from "@playwright/test";
import * as path from "path";
import { promises } from "fs";
import { AdvancedMatcher } from "./types";

export async function serveFromHar(
	har: Har,
	options: {
		notFound?: "abort" | "fallback" | ((route: Route) => Promise<void>);
		url?: string | RegExp;
		matcher: Matcher | AdvancedMatcher;
		dirName: string;
	},
	page: Page,
): Promise<void> {
	options.notFound ??= "abort";
	options.url ??= /.*/;

	test.step(
		"advancedRouteFromHAR",
		async () => {
			await page.route(options.url ?? /.*/, async (route) => {
				let entry = typeof options.matcher === "function" ?
					await findEntry(har, route.request(), options!.matcher) :
					await (options.matcher.findEntry ?? findEntry)(har, route.request(), options!.matcher.matchFunction);
				if("postProcess" in options.matcher && options.matcher.postProcess) {
					entry = options.matcher.postProcess(entry, route);
				}
				if (entry === null) {
					if (options?.notFound === "fallback") {
						route.fallback();
					} else if (typeof options?.notFound === "function") {
						await options?.notFound?.(route);
					} else {
						route.abort();
					}
				} else {
					route.fulfill({
						status: entry.response.status,
						headers: Object.fromEntries(entry.response.headers.map((header) => [header.name, header.value])),
						body: await parseContent(entry.response.content, options.dirName),
					});
				}
			});
		},
		{ box: true },
	);
}

async function bestMatches(har: Har, request: Request, matcher: Matcher) {
	const scored = await Promise.all(
		har.log.entries
			.filter((entry) => !entry._apiRequest)
			.map(async (entry, index) => ({ entry, index, score: await matcher(request, entry) })),
	);
	const best = scored.reduce((max, { score }) => (score > max ? score : max), -1);
	return scored.filter(({ score }) => score >= 0 && score === best);
}

export async function findEntry(har: Har, request: Request, matcher: Matcher = defaultMatcher) {
	const matches = await bestMatches(har, request, matcher);
	return matches[0]?.entry ?? null;
}

/** Cycle through equally good matches in recording order, independently for each loaded HAR. */
export function roundRobin(matcher: Matcher = defaultMatcher) {
	const cursors = new WeakMap<Har, Map<string, number>>();
	return {
		async findEntry(har: Har, request: Request) {
			const matches = await bestMatches(har, request, matcher);
			if (matches.length < 2) return matches[0]?.entry ?? null;

			// The same URL can have different winning groups, e.g. two distinct POST bodies.
			const key = matches.map(({ index }) => index).join(",");
			let positions = cursors.get(har);
			if (!positions) {
				positions = new Map();
				cursors.set(har, positions);
			}
			const next = positions.get(key) ?? 0;
			positions.set(key, (next + 1) % matches.length);
			return matches[next].entry;
		},
	};
}

export async function parseContent(
	content: Omit<Content & { _file?: string }, "text"> & { text?: Buffer | string },
	dirName: string = ".",
) {
	if (!content) return undefined;
	if (content._file && !content.text) {
		const contentFilePath = path.join(dirName, content._file);
		content.text = await promises.readFile(contentFilePath);
	}
	if (!content.text) return undefined;
	if (content.encoding === "base64" && typeof content.text === "string") {
		return Buffer.from(content.text, "base64");
	} else {
		return content.text;
	}
}
