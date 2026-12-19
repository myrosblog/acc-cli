import accSdk from "@adobe/acc-js-sdk";
const { DomUtil } = accSdk;
import {
  XPath,
  XPathElement,
  DomException,
} from "@adobe/acc-js-sdk/src/domUtil.js";

/**
 * acc-js-sdk DomUtil with the xpath and decompose helpers of pull and watch.
 *
 * @class DomUtilAcc
 */
class DomUtilAcc extends DomUtil {
  static XPATH_ATTR = "@";

  /**
   * @see https://github.com/adobe/acc-js-sdk/blob/v1.1.61/src/domUtil.js#L313
   * @param {XPathElement} xpathElement the XPath element to check
   * @returns {boolean} true if the provided xpathElement is an attribute
   * @throws {DomException} if the provided xpathElement is not an instanceof XPathElement
   */
  static xpathElementIsAttribute(xpathElement) {
    if (!(xpathElement instanceof XPathElement)) {
      throw new DomException(
        `The provided xpathElement ${xpathElement} is not an attribute`,
      );
    }
    return xpathElement.asString()[0] === DomUtilAcc.XPATH_ATTR;
  }

  /**
   * @see https://github.com/adobe/acc-js-sdk/blob/v1.1.61/src/domUtil.js#L324
   * @param {XPathElement} xpathElement the XPath element to get the attribute name from
   * @returns {string} the attribute name (without the leading "@")
   * @throws {DomException} if the provided xpathElement is not an attribute
   */
  static getXpathAttributeName(xpathElement) {
    if (!DomUtilAcc.xpathElementIsAttribute(xpathElement)) {
      throw new DomException(
        `The provided xpathElement ${xpathElement} is not an attribute`,
      );
    }
    return xpathElement.asString().substring(1);
  }

  /**
   * From a start element, get the last element of the xpath.
   * Examples with <service mode="0"><social category="1"/></service>:
   * - xpath: "@mode" => returns <service>
   * - xpath: "social/@category" => returns <social>
   * Edge cases:
   * - Does not work with absolute xpath (starting with "/") => will return start element
   * - Does not work with empty xpath => will return start element
   * Based on the acc-js-sdk XtkSchemaNode.findNode implementation
   * @see https://github.com/adobe/acc-js-sdk/blob/v1.1.61/src/application.js#L834
   * @param {Element} startElement the starting element to traverse from
   * @param {string} xpathStr the xpath string to traverse
   * @returns {Element} the last element of the xpath, or the startElement if the xpath is empty or absolute
   */
  static findLastElement(startElement, xpathStr) {
    const xpath = new XPath(xpathStr);

    let node = startElement;
    if (xpath.isEmpty() || xpath.isAbsolute() || xpath.isSelf()) {
      return startElement;
    }

    // for each xpath chunk
    const elements = xpath.getElements();
    // traverse the DOM
    while (node && elements.length > 0) {
      const element = elements.shift();
      const name = element.asString();

      if (element.isSelf()) {
        // "." - rester sur le même nœud
        continue;
      } else if (element.isParent()) {
        // ".." - remonter au parent
        node = node.parentNode;
      } else if (DomUtilAcc.xpathElementIsAttribute(element)) {
        // Attribut
        break;
      } else {
        // Élément enfant
        node = DomUtil.getFirstChildElement(node, name);
      }
    }

    return node;
  }

  /**
   * Resolves the element an xpath leads to and, when it ends with an attribute,
   * that attribute's name. Same limits as findLastElement for absolute xpaths.
   * Examples with <service mode="0"><social category="1"/></service>:
   * - "social/@category" => { node: <social>, attributeName: "category" }
   * - "social" => { node: <social>, attributeName: null }
   * - "absent/@mode" => { node: null, attributeName: "mode" }
   * - "" => { node: null, attributeName: null }
   *
   * @param {Element} startElement the starting element to traverse from
   * @param {string} xpathStr the xpath string to traverse
   * @returns {{node: Element|null, attributeName: string|null}} the element the
   *   xpath leads to (null if an element on the way is missing) and the
   *   attribute name (null if the xpath does not end with an attribute)
   */
  static resolveXPathTarget(startElement, xpathStr) {
    const xpathElements = new XPath(xpathStr).getElements();
    const lastXpathElement = xpathElements[xpathElements.length - 1];
    if (!lastXpathElement) {
      return { node: null, attributeName: null };
    }

    return {
      node: DomUtilAcc.findLastElement(startElement, xpathStr),
      attributeName: DomUtilAcc.xpathElementIsAttribute(lastXpathElement)
        ? DomUtilAcc.getXpathAttributeName(lastXpathElement)
        : null,
    };
  }

  /**
   * Builds an XML document with the content as CDATA, nesting one element per
   * xpath chunk under a root named after the schema.
   * This is the write-side mirror of findLastElement, which walks an existing
   * document to decompose it.
   *
   * @param {string} xpath the xpath from acc.config.json
   * @param {string} currentContent the content of the watched file
   * @param {string} schemaName the schema name to use as the XML root tag
   * @returns {Document} the XML built
   */
  static buildXmlFromPath(xpath, currentContent, schemaName) {
    const parts = xpath.split("/");
    const doc = DomUtil.newDocument(schemaName); // docRoot must be the schemaName
    let current = doc.documentElement;
    const firstIndex = 0;
    for (let i = firstIndex; i < parts.length; i++) {
      const el = doc.createElement(parts[i]);
      current.appendChild(el);
      current = el;
    }
    // A CDATA section cannot carry its own terminator, and the DOM throws on it.
    // "]]>" is split across two adjacent sections ("]]" then ">"), which the
    // server reads back as the original text. An entity such as "&gt;" would be
    // stored literally, since a CDATA section is not decoded.
    const chunks = currentContent.split("]]>");
    chunks.forEach((chunk, index) => {
      const opening = index > 0 ? ">" : "";
      const closing = index < chunks.length - 1 ? "]]" : "";
      current.appendChild(doc.createCDATASection(opening + chunk + closing));
    });
    return doc;
  }

  /**
   * Returns the content to save for a decomposed element: the element itself
   * as XML when it holds child elements, its text or CDATA value otherwise.
   * DomUtil.elementValue only reads text nodes, so child elements would be lost.
   *
   * @param {Element} element the element targeted by the decompose xpath
   * @returns {string} the XML of the element, or its text value
   */
  static getDecomposedContent(element) {
    if (DomUtil.getFirstChildElement(element)) {
      return DomUtil.toXMLString(element);
    }
    return DomUtil.elementValue(element);
  }
}

export default DomUtilAcc;
