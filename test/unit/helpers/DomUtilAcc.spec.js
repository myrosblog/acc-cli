import { expect } from "chai";
import accSdk from "@adobe/acc-js-sdk";
const { DomUtil } = accSdk;
import { DomException, XPath } from "@adobe/acc-js-sdk/src/domUtil.js";
import DomUtilAcc from "../../../src/helpers/DomUtilAcc.js";

// A fresh document per call, as some helpers edit the tree
const service = () =>
  DomUtil.parse(`<service mode="0"><social category="1"/></service>`)
    .documentElement;

// The XPathElement of an xpath that has a single step
const xpathElement = (xpath) => new XPath(xpath).getElements()[0];

describe("helpers/DomUtilAcc", () => {
  describe("xpathElementIsAttribute", () => {
    it("should tell an attribute step from an element step", () => {
      expect(DomUtilAcc.xpathElementIsAttribute(xpathElement("@mode"))).to.be
        .true;
      expect(DomUtilAcc.xpathElementIsAttribute(xpathElement("social"))).to.be
        .false;
    });

    it("should throw a DomException for something that is not an XPathElement", () => {
      expect(() => DomUtilAcc.xpathElementIsAttribute("@mode")).to.throw(
        DomException,
      );
    });
  });

  describe("getXpathAttributeName", () => {
    it("should return the attribute name without the @", () => {
      expect(DomUtilAcc.getXpathAttributeName(xpathElement("@mode"))).to.equal(
        "mode",
      );
    });

    it("should throw a DomException for an element step", () => {
      expect(() =>
        DomUtilAcc.getXpathAttributeName(xpathElement("social")),
      ).to.throw(DomException);
    });
  });

  describe("findLastElement", () => {
    it("should return the start element for an empty, absolute or self xpath", () => {
      for (const xpath of ["", "/service", "."]) {
        const root = service();
        expect(DomUtilAcc.findLastElement(root, xpath), xpath).to.equal(root);
      }
    });

    it("should return the element holding a trailing attribute", () => {
      const node = DomUtilAcc.findLastElement(service(), "social/@category");
      expect(node.nodeName).to.equal("social");
    });

    it("should skip a . step and follow a .. step to the parent", () => {
      const root = service();
      expect(
        DomUtilAcc.findLastElement(root, "./social/@category").nodeName,
      ).to.equal("social");
      expect(DomUtilAcc.findLastElement(root, "social/../@mode")).to.equal(
        root,
      );
    });

    it("should return null when an element on the way is missing", () => {
      expect(DomUtilAcc.findLastElement(service(), "absent/@mode")).to.be.null;
    });
  });

  describe("buildXmlFromPath", () => {
    it("should nest the xpath elements and wrap the content in CDATA", () => {
      const doc = DomUtilAcc.buildXmlFromPath(
        "content/html/source",
        "<p>hello</p>",
        "delivery",
      );

      const xml = DomUtil.toXMLString(doc.documentElement);
      expect(xml).to.include("<delivery>");
      expect(xml).to.include("<content><html><source>");
      expect(xml).to.include("<![CDATA[<p>hello</p>]]>");
    });

    it("should split the CDATA terminator across two sections", () => {
      const content = "const a = ']]>'; const b = ']]]>';";
      const doc = DomUtilAcc.buildXmlFromPath("data", content, "javascript");

      const xml = DomUtil.toXMLString(doc.documentElement);
      expect(xml).to.equal(
        "<javascript><data><![CDATA[const a = ']]]]><![CDATA[>'; const b = ']]]]]><![CDATA[>';]]></data></javascript>",
      );
      // A parser reads the adjacent sections back as the original text
      const parsed = DomUtil.parse(xml).documentElement;
      expect(parsed.firstElementChild.textContent).to.equal(content);
    });
  });

  describe("resolveXPathTarget", () => {
    it("should resolve an attribute of the start element", () => {
      const root = service();
      const { node, attributeName } = DomUtilAcc.resolveXPathTarget(
        root,
        "@mode",
      );
      expect(node).to.equal(root);
      expect(attributeName).to.equal("mode");
    });

    it("should resolve an attribute of a child element", () => {
      const root = service();
      const { node, attributeName } = DomUtilAcc.resolveXPathTarget(
        root,
        "social/@category",
      );
      expect(node.nodeName).to.equal("social");
      expect(attributeName).to.equal("category");
    });

    it("should resolve an element with no attribute name", () => {
      const root = service();
      const { node, attributeName } = DomUtilAcc.resolveXPathTarget(
        root,
        "social",
      );
      expect(node.nodeName).to.equal("social");
      expect(attributeName).to.be.null;
    });

    it("should return a null node when an element on the way is missing", () => {
      const { node, attributeName } = DomUtilAcc.resolveXPathTarget(
        service(),
        "absent/@mode",
      );
      expect(node).to.be.null;
      expect(attributeName).to.equal("mode");
    });

    it("should return nothing for an empty xpath", () => {
      expect(DomUtilAcc.resolveXPathTarget(service(), "")).to.deep.equal({
        node: null,
        attributeName: null,
      });
    });
  });

  describe("getDecomposedContent", () => {
    const firstChild = (xml) => DomUtil.parse(xml).documentElement.firstChild;

    it("should return the text value", () => {
      const element = firstChild(`<sql><data>SELECT 1;</data></sql>`);
      expect(DomUtilAcc.getDecomposedContent(element)).to.equal("SELECT 1;");
    });

    it("should return the CDATA value", () => {
      const element = firstChild(
        `<sql><data><![CDATA[SELECT '<b>';]]></data></sql>`,
      );
      expect(DomUtilAcc.getDecomposedContent(element)).to.equal(
        "SELECT '<b>';",
      );
    });

    it("should return the element as XML when it holds child elements", () => {
      const element = firstChild(
        `<workflow><activities id="1"><end name="end"/></activities></workflow>`,
      );
      expect(DomUtilAcc.getDecomposedContent(element)).to.equal(
        `<activities id="1"><end name="end"/></activities>`,
      );
    });

    it("should return an empty string for an empty element", () => {
      const element = firstChild(`<workflow><activities/></workflow>`);
      expect(DomUtilAcc.getDecomposedContent(element)).to.equal("");
    });
  });
});
