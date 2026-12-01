import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createIssueUrl, inferTitle, rankRepositories, repositoryKey, resolveRepositorySelection } from "./router.js";

const repositories = JSON.parse(await readFile(new URL("./repositories.json", import.meta.url), "utf8"));

const [paymentCandidate] = rankRepositories(repositories, "Fix the cash out interface on pay.ubq.fi because the claim screen is not centered.");
assert.equal(paymentCandidate.repository.name, "pay.ubq.fi");
assert.ok(Number.isInteger(paymentCandidate.matchScore));
assert.ok(paymentCandidate.matchScore >= 0 && paymentCandidate.matchScore <= 100);

const [kernelCandidate] = rankRepositories(repositories, "Route a new webhook command to the correct plugin in the kernel.");
assert.equal(kernelCandidate.repository.name, "ubiquity-os-kernel");

assert.equal(inferTitle("Fix proposal routing\nMore detail"), "Fix proposal routing");

const issueUrl = createIssueUrl(repositories[0], "Fix payout", "Body");
assert.equal(issueUrl, "https://github.com/ubiquity/pay.ubq.fi/issues/new?title=Fix+payout&body=Body");

// URLSearchParams keeps reserved characters inside the query values.
const encodedUrl = createIssueUrl(repositories[0], "Cash out & claims #3", "Steps:\n1. open pay.ubq.fi?tab=claims");
const encodedParams = new URL(encodedUrl).searchParams;
assert.equal(encodedParams.get("title"), "Cash out & claims #3");
assert.equal(encodedParams.get("body"), "Steps:\n1. open pay.ubq.fi?tab=claims");

// Regression: a repository chosen manually stays selected even when later
// proposal edits drop it out of the ranked suggestions.
const suggestions = rankRepositories(repositories, "Route a new webhook command to the correct plugin in the kernel.", 2);
const manualKey = "ubiquity/pay.ubq.fi";
assert.ok(
  !suggestions.some(({ repository }) => repositoryKey(repository) === manualKey),
  `${manualKey} is expected to fall outside this proposal's top suggestions`
);

const preserved = resolveRepositorySelection(repositories, suggestions, manualKey);
assert.equal(preserved.selected, manualKey);
assert.deepEqual(preserved.options, ["", ...suggestions.map(({ repository }) => repositoryKey(repository)), manualKey]);
assert.ok(preserved.options.includes(""), "the Auto entry stays available so an explicit choice can be released");

// A selection that is not part of the committed catalog is never selected or offered.
const rejected = resolveRepositorySelection(repositories, suggestions, "some-org/not-in-catalog");
assert.equal(rejected.selected, "");
assert.ok(!rejected.options.includes("some-org/not-in-catalog"));
assert.ok(rejected.options.every((key) => key === "" || repositories.some((repository) => repositoryKey(repository) === key)));

// Without an explicit choice the select rests on the "" Auto sentinel instead
// of on the top-ranked key itself, so re-picking the repository currently on
// screen fires a change event and records the choice (issue #137 regression).
const automatic = resolveRepositorySelection(repositories, suggestions, null);
assert.equal(automatic.selected, "");
assert.deepEqual(automatic.options, ["", ...suggestions.map(({ repository }) => repositoryKey(repository))]);
assert.equal(automatic.autoKey, repositoryKey(suggestions[0].repository));

// Picking that displayed repository explicitly must survive later proposal
// edits that re-rank the catalog with a different repository on top.
const displayedKey = automatic.autoKey;
const laterSuggestions = rankRepositories(repositories, "Fix the cash out interface on pay.ubq.fi because the claim screen is not centered.", 2);
assert.notEqual(repositoryKey(laterSuggestions[0].repository), displayedKey);

const afterReRank = resolveRepositorySelection(repositories, laterSuggestions, displayedKey);
assert.equal(afterReRank.selected, displayedKey);
assert.ok(afterReRank.options.includes(displayedKey), "the explicit choice stays offered even when it drops out of the top suggestions");

// Regression: manual title tracking is wired before the catalog request so a
// title typed during the in-flight fetch is captured, not overwritten.
const mainSource = await readFile(new URL("./main.js", import.meta.url), "utf8");
const titleWiringIndex = mainSource.indexOf('titleInput.addEventListener("input"');
const catalogAwaitIndex = mainSource.indexOf("await loadRepositories()");
assert.ok(titleWiringIndex !== -1 && catalogAwaitIndex !== -1);
assert.ok(titleWiringIndex < catalogAwaitIndex, "the manual title listener must be registered before the first await");

console.log("proposal-router tests passed");
