import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DOCS } from "../../src/content/docs.ts";
import { SITE } from "../../src/content/site.ts";
import { renderDoc, repositoryLink } from "../../src/site/renderDoc.ts";

// A document on the site may point at code in the repository: an example or a package. Such a
// link opens the file or the folder on GitHub. Any other file that is not published keeps its
// text and loses its link.

const repo = SITE.repository;
const outside = 'target="_blank" rel="noopener noreferrer"';

function page(source: string): string {
  const doc = DOCS.find((d) => d.source === source);
  assert.ok(doc, `${source} is not published`);
  return renderDoc(doc);
}

describe("links from a document to code", () => {
  it("opens an example file on GitHub", () => {
    assert.equal(
      repositoryLink("examples/langgraph-check-before-paying/README.md"),
      `${repo}/blob/main/examples/langgraph-check-before-paying/README.md`,
    );
  });

  it("opens a folder as a tree, with or without a closing slash", () => {
    assert.equal(
      repositoryLink("examples/paid-service"),
      `${repo}/tree/main/examples/paid-service`,
    );
    assert.equal(repositoryLink("packages/python-sdk/"), `${repo}/tree/main/packages/python-sdk`);
  });

  it("gives no link to a path that does not exist", () => {
    assert.equal(repositoryLink("examples/no-such-example/README.md"), null);
  });

  it("gives no link outside the examples and the packages", () => {
    assert.equal(repositoryLink("docs/deployment.md"), null);
    assert.equal(repositoryLink("examples/../docs/deployment.md"), null);
    assert.equal(repositoryLink("packages/../../outside"), null);
  });

  it("links the examples and the package a framework guide names", () => {
    const html = page("docs/frameworks.md");
    assert.ok(
      html.includes(
        `<a href="${repo}/blob/main/examples/langgraph-check-before-paying/README.md" ${outside}>the LangGraph check-before-paying example</a>`,
      ),
      "the check-before-paying example has no link",
    );
    assert.ok(
      html.includes(`<a href="${repo}/tree/main/packages/python-sdk" ${outside}>`),
      "the Python SDK folder has no link",
    );
  });

  it("keeps the section of a package README in the link", () => {
    const html = page("docs/quickstart.md");
    assert.ok(
      html.includes(
        `<a href="${repo}/blob/main/packages/python-sdk/README.md#pay-on-proof-sell-a-service-and-be-paid-after-it-is-checked" ${outside}>`,
      ),
    );
  });

  it("still shows a document that is not published as plain text", () => {
    const html = page("docs/frameworks.md");
    assert.ok(html.includes("developer-experience"), "the text is gone");
    assert.ok(!html.includes("developer-experience.md"), "an unpublished document got a link");
  });
});
