import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { splitAmounts } from '../lib/amounts';
import styles from './Markdown.module.css';

/**
 * Safe Markdown for untrusted model output (docs/03_UI_Spec.md MessageBubble,
 * docs/04_TRD.md ADR02). Raw HTML is dropped (`skipHtml`), URLs pass the
 * react-markdown allowlist (http, https, mailto, …; javascript:/data:/vbscript:
 * become empty), images never load (alt text only; CSP img-src 'self' also
 * blocks them), links open in a new tab without referrer or opener, and code
 * blocks scroll inside their own box. Nothing in the text is ever executed.
 */
const components: Components = {
  a({ href, children }) {
    if (!href) return <span>{children}</span>;
    return (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
        {children}
      </a>
    );
  },
  img({ alt }) {
    return <span className={styles.imageAlt}>{alt ? `[${alt}]` : ''}</span>;
  },
  pre({ children }) {
    // Focusable so keyboard users can scroll wide code horizontally.
    return (
      <pre className={styles.pre} tabIndex={0}>
        {children}
      </pre>
    );
  },
  table({ children }) {
    return (
      <div className={styles.tableWrap}>
        <table>{children}</table>
      </div>
    );
  },
};

interface HtmlNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, never>;
  children?: HtmlNode[];
}

/** T144: money amounts in bold; code, links and text that is already bold stay as they are. */
function boldAmounts() {
  const visit = (node: HtmlNode) => {
    if (!node.children || ['code', 'pre', 'a', 'strong', 'th'].includes(node.tagName ?? '')) return;
    node.children = node.children.flatMap((child): HtmlNode[] => {
      if (child.type !== 'text') {
        visit(child);
        return [child];
      }
      return splitAmounts(child.value ?? '').map(({ text, amount }) =>
        amount
          ? { type: 'element', tagName: 'strong', properties: {}, children: [{ type: 'text', value: text }] }
          : { type: 'text', value: text },
      );
    });
  };
  return visit;
}

function safeUrl(url: string): string {
  const cleaned = defaultUrlTransform(url);
  // Only absolute web/mail links; relative links could target this app's own API.
  return /^(https?:|mailto:)/i.test(cleaned) ? cleaned : '';
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className={styles.markdown}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[boldAmounts]}
        skipHtml
        urlTransform={safeUrl}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
