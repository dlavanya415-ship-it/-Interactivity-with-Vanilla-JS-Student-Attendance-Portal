/**
 * Safe DOM construction helpers.
 * Strictly uses createElement / createElementNS / textContent / DocumentFragment.
 * Zero innerHTML, outerHTML, insertAdjacentHTML, or document.write sinks.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

// Strict allowlist of HTML attributes permitted through el()/svgEl() helpers.
const BLOCKED_ATTR_PREFIX = /^on/i;

function applyAttrs(node, attrs) {
  if (!attrs) return;
  for (const [key, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (BLOCKED_ATTR_PREFIX.test(key)) {
      throw new Error(`Inline event handler attribute "${key}" is disallowed.`);
    }
    if (key === 'href' || key === 'src') {
      const strVal = String(val).trim();
      if (/^(javascript|data|vbscript):/i.test(strVal)) {
        throw new Error(`Unsafe URL scheme blocked for "${key}".`);
      }
    }
    if (key === 'className') {
      node.setAttribute('class', String(val));
    } else if (key === 'textContent') {
      node.textContent = String(val);
    } else if (key === 'dataset' && typeof val === 'object') {
      for (const [dataKey, dataVal] of Object.entries(val)) {
        if (dataVal !== undefined && dataVal !== null) {
          node.dataset[dataKey] = String(dataVal);
        }
      }
    } else if (val === true) {
      node.setAttribute(key, '');
    } else {
      node.setAttribute(key, String(val));
    }
  }
}

function appendChildren(parent, children) {
  if (!children) return;
  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

/**
 * Safely creates an HTML element with optional attributes and text/Node children.
 * @param {string} tag
 * @param {Record<string, unknown>} [attrs]
 * @param {Array<Node|string|number|boolean|null|undefined>|Node|string|number} [children]
 */
export function el(tag, attrs, children) {
  const node = document.createElement(tag);
  applyAttrs(node, attrs);
  appendChildren(node, children);
  return node;
}

/**
 * Safely creates an SVG element in the SVG namespace without innerHTML.
 * @param {string} tag
 * @param {Record<string, unknown>} [attrs]
 * @param {Array<Node|string|number|boolean|null|undefined>|Node|string|number} [children]
 */
export function svgEl(tag, attrs, children) {
  const node = document.createElementNS(SVG_NS, tag);
  applyAttrs(node, attrs);
  appendChildren(node, children);
  return node;
}

/**
 * Creates a DocumentFragment populated with safe DOM nodes.
 * @param {Array<Node|string|number|boolean|null|undefined>} nodes
 */
export function fragment(nodes) {
  const frag = document.createDocumentFragment();
  appendChildren(frag, nodes);
  return frag;
}

/**
 * Replaces all children of container safely using replaceChildren (no innerHTML).
 * @param {Element} container
 * @param  {...Node|string} children
 */
export function replaceSafe(container, ...children) {
  const frag = document.createDocumentFragment();
  appendChildren(frag, children);
  container.replaceChildren(frag);
}
