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
   * Returns the last element of an xpath, without its attribute: "social/@category" => <social>.
   * An empty or absolute xpath returns the start element.
   * @see https://github.com/adobe/acc-js-sdk/blob/v1.1.61/src/application.js#L834
   * @param {Element} startElement the starting element to traverse from
   * @param {string} xpathStr the xpath string to traverse
   * @returns {Element} the last element of the xpath, or the startElement if the xpath is empty or absolute
   */
  static findLastElement(startElement, xpathStr) {
    const xpath = new XPath(xpathStr);

    if (xpath.isEmpty() || xpath.isAbsolute() || xpath.isSelf()) {
      return startElement;
    }

    let node = startElement;
    for (const element of xpath.getElements()) {
      if (!node || DomUtilAcc.xpathElementIsAttribute(element)) {
        break;
      }
      if (element.isParent()) {
        node = node.parentNode;
      } else if (!element.isSelf()) {
        node = DomUtil.getFirstChildElement(node, element.asString());
      }
    }

    return node;
  }

  /**
   * Resolves the element an xpath leads to, and the attribute it ends with:
   * "social/@category" => { node: <social>, attributeName: "category" }.
   *
   * @param {Element} startElement the starting element to traverse from
   * @param {string} xpathStr the xpath string to traverse
   * @returns {{node: Element|null, attributeName: string|null}} the element (null if missing or empty xpath) and the attribute (null if none)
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
   * Builds an XML document with the content as CDATA, nesting one element per xpath chunk
   * under a root named after the schema. Reverse of findLastElement.
   *
   * @param {string} xpath the xpath from acc.config.json
   * @param {string} currentContent the content of the watched file
   * @param {string} schemaName the schema name to use as the XML root tag
   * @returns {Document} the XML built
   */
  static buildXmlFromPath(xpath, currentContent, schemaName) {
    const doc = DomUtil.newDocument(schemaName); // docRoot must be the schemaName
    let current = doc.documentElement;
    for (const name of xpath.split("/")) {
      current = current.appendChild(doc.createElement(name));
    }
    // CDATA is not decoded: "]]>" is split across two sections, as "]]&gt;" would be stored as is
    const chunks = currentContent.split("]]>");
    chunks.forEach((chunk, index) => {
      const opening = index > 0 ? ">" : "";
      const closing = index < chunks.length - 1 ? "]]" : "";
      current.appendChild(doc.createCDATASection(opening + chunk + closing));
    });
    return doc;
  }

  /**
   * Returns the content to save for a decomposed element: its XML when it has child elements
   * (DomUtil.elementValue would lose them), its text or CDATA value otherwise.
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
